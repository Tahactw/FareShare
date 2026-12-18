-- Issue #957 (2026-12-18, Agent 1): smart waitlist for full trips.
--
-- Verified on main: home filtered seats_available > 0, join disabled
-- at zero, find_matching_trips required seats; a freed seat only
-- produced a lobby system message. No waitlist existed.
--
-- Design (documented numbers):
--   * Hold: 90 seconds. When a seat frees (leave / removal), the
--     first eligible waiting person gets an offer (push + inbox via
--     notify_push) and the seat is HELD (seats_available decremented)
--     so direct reserve cannot steal it during the countdown.
--   * Fair order: first-come (created_at), skipping (but keeping
--     waiting) anyone currently ineligible: seats_needed > freed
--     seats, gender policy, block with creator/participant,
--     unverified/restricted, another live trip (one-active rule,
--     #954), expired intent (#955), removed from this trip (#956).
--   * Accept is atomic: hold released and reserve_trip_seat runs in
--     the same transaction with all its checks; any failure rolls
--     back and the offer survives. Two acceptances on one seat:
--     trip-row + waitlist-row locks give exactly one winner.
--   * Expiry: expire_waitlist_offers() passes expired offers to the
--     next person and kills waiting rows on closed/expired trips.
--     pg_cron every minute when available (90s hold therefore passes
--     within ~90-150s worst case) plus opportunistic lobby calls;
--     offer_next_waitlisted also expires stale offers inline whenever
--     a seat frees. Waiting also dies with trip cancel (hooked into
--     cancel_trip_internal) — no ghost notifications.
--   * One active wait per user overall (waiting/offered), mirroring
--     the one-active-trip spirit; cancel waiting in one tap
--     (leave_waitlist releases any hold and offers the next person).
--   * Privacy: waitlist rows are own-row SELECT only; all writes via
--     RPCs; no phone numbers anywhere (notify_push only).
--   * A full trip is never presented as directly bookable: joining
--     the waitlist when seats are actually available raises
--     'seats_available' so the UI sends the user to book directly.
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE TABLE IF NOT EXISTS public.trip_waitlist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  intent_id UUID REFERENCES public.commute_intents(id) ON DELETE SET NULL,
  seats_needed INT NOT NULL DEFAULT 1 CHECK (seats_needed BETWEEN 1 AND 3),
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'offered', 'accepted', 'expired', 'cancelled')),
  offer_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_waitlist_one_active_per_user
  ON public.trip_waitlist (user_id)
  WHERE status IN ('waiting', 'offered');
CREATE INDEX IF NOT EXISTS idx_waitlist_trip_queue
  ON public.trip_waitlist (trip_id, status, created_at);

ALTER TABLE public.trip_waitlist ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS trip_waitlist_select_own ON public.trip_waitlist;
CREATE POLICY trip_waitlist_select_own
  ON public.trip_waitlist FOR SELECT
  USING (user_id = public.current_auth_user_id());
REVOKE ALL ON public.trip_waitlist FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.trip_waitlist TO authenticated;

-- Internal: expire stale offers for one trip, then offer the first
-- eligible waiting person while seats are available. Caller may
-- already hold the trip row lock (leave/removal); re-locking in the
-- same transaction is a no-op.
CREATE OR REPLACE FUNCTION public.offer_next_waitlisted(p_trip_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_candidate RECORD;
  v_expired RECORD;
BEGIN
  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Trip closed/expired: waiting dies cleanly, holds released.
  IF v_trip.status <> 'matching' OR v_trip.departure_window_end <= now() THEN
    UPDATE public.trip_waitlist
    SET status = 'expired', offer_expires_at = NULL, updated_at = now()
    WHERE trip_id = p_trip_id AND status IN ('waiting', 'offered');
    RETURN;
  END IF;

  -- Expire stale offers first, releasing their holds.
  FOR v_expired IN
    UPDATE public.trip_waitlist
    SET status = 'expired', offer_expires_at = NULL, updated_at = now()
    WHERE trip_id = p_trip_id
      AND status = 'offered'
      AND offer_expires_at <= now()
    RETURNING seats_needed
  LOOP
    UPDATE public.trips
    SET seats_available = LEAST(total_seats, seats_available + v_expired.seats_needed),
        updated_at = now()
    WHERE id = p_trip_id;
  END LOOP;
  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id;

  -- Offer while seats remain (usually one offer; loop covers a
  -- multi-seat release with several 1-seat waiters).
  LOOP
    SELECT w.* INTO v_candidate
    FROM public.trip_waitlist w
    JOIN public.user_profiles up ON up.user_id = w.user_id
    WHERE w.trip_id = p_trip_id
      AND w.status = 'waiting'
      AND w.seats_needed <= v_trip.seats_available
      AND up.student_status = 'verified'
      AND (up.restricted_until IS NULL OR up.restricted_until <= now())
      AND (v_trip.gender_policy = 'any'
           OR (v_trip.gender_policy = 'female_only' AND up.gender = 'female')
           OR (v_trip.gender_policy = 'male_only' AND up.gender = 'male'))
      AND NOT public.users_have_block(w.user_id, v_trip.creator_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.trip_participants tp
        JOIN public.user_blocks b
          ON (b.blocker_id = w.user_id AND b.blocked_id = tp.user_id)
          OR (b.blocker_id = tp.user_id AND b.blocked_id = w.user_id)
        WHERE tp.trip_id = p_trip_id
          AND tp.user_id <> w.user_id
          AND tp.status NOT IN ('cancelled', 'completed', 'no_show'))
      AND NOT EXISTS (
        SELECT 1 FROM public.trip_participants tp
        WHERE tp.trip_id = p_trip_id AND tp.user_id = w.user_id
          AND (tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
               OR tp.cancellation_reason = 'removed_by_creator'))
      AND NOT EXISTS (
        SELECT 1 FROM public.trips t
        WHERE t.id <> p_trip_id
          AND (t.status IN ('boarding', 'in_progress')
               OR (t.status IN ('matching', 'locked')
                   AND t.departure_window_end > now()))
          AND (t.creator_id = w.user_id
               OR EXISTS (
                 SELECT 1 FROM public.trip_participants tp
                 WHERE tp.trip_id = t.id AND tp.user_id = w.user_id
                   AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded'))))
      AND (w.intent_id IS NULL OR EXISTS (
        SELECT 1 FROM public.commute_intents ci
        WHERE ci.id = w.intent_id AND ci.user_id = w.user_id
          AND ci.status = 'searching'
          AND LEAST(COALESCE(ci.expires_at, ci.departure_window_end),
                    COALESCE(ci.departure_window_end, ci.expires_at)) > now()))
    ORDER BY w.created_at ASC, w.id ASC
    LIMIT 1
    FOR UPDATE OF w;

    IF NOT FOUND THEN
      RETURN;
    END IF;

    UPDATE public.trip_waitlist
    SET status = 'offered',
        offer_expires_at = now() + INTERVAL '90 seconds',
        updated_at = now()
    WHERE id = v_candidate.id;
    UPDATE public.trips
    SET seats_available = seats_available - v_candidate.seats_needed,
        updated_at = now()
    WHERE id = p_trip_id;
    PERFORM public.notify_push(
      ARRAY[v_candidate.user_id],
      'فضي مكان في مشوارك!',
      'مكان فضي في مشوار ' || v_trip.destination_label ||
        ' ومحجوز ليك 90 ثانية بس. افتح المشوار واقبل العرض قبل ما يروح لغيرك!',
      '/trips/' || p_trip_id || '/lobby',
      'waitlist-' || p_trip_id,
      'waitlist_offer',
      p_trip_id
    );
    SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.offer_next_waitlisted(UUID)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.join_waitlist(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL
)
RETURNS public.trip_waitlist
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_trip public.trips%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
  v_row public.trip_waitlist%ROWTYPE;
  v_active_trip_id UUID;
  v_prev RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF p_seats IS NULL OR p_seats < 1 OR p_seats > 3 THEN
    RAISE EXCEPTION 'Seats must be between 1 and 3';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_uid));

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_uid;
  IF NOT FOUND OR v_profile.student_status <> 'verified'
     OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > now()) THEN
    RAISE EXCEPTION 'Account not verified or temporarily restricted';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status <> 'matching'
     OR v_trip.departure_window_end <= now() THEN
    RAISE EXCEPTION 'Trip is no longer accepting riders';
  END IF;
  IF v_trip.creator_id = v_uid THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;
  IF v_trip.seats_available >= p_seats THEN
    RAISE EXCEPTION 'seats_available';
  END IF;
  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF public.users_have_block(v_uid, v_trip.creator_id) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id AND user_id = v_uid
      AND (status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
           OR cancellation_reason = 'removed_by_creator')
  ) THEN
    RAISE EXCEPTION 'already_in_trip';
  END IF;
  -- One-active-trip rule (#954) applies to waiting too.
  SELECT t.id INTO v_active_trip_id
  FROM public.trips t
  WHERE (t.status IN ('boarding', 'in_progress')
         OR (t.status IN ('matching', 'locked')
             AND t.departure_window_end > now()))
    AND (t.creator_id = v_uid
         OR EXISTS (
           SELECT 1 FROM public.trip_participants tp
           WHERE tp.trip_id = t.id AND tp.user_id = v_uid
             AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')))
  ORDER BY t.created_at ASC LIMIT 1;
  IF v_active_trip_id IS NOT NULL THEN
    RAISE EXCEPTION 'already_active_trip:%', v_active_trip_id;
  END IF;
  IF p_intent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.commute_intents
    WHERE id = p_intent_id AND user_id = v_uid AND status = 'searching'
      AND LEAST(COALESCE(expires_at, departure_window_end),
                COALESCE(departure_window_end, expires_at)) > now()
  ) THEN
    RAISE EXCEPTION 'intent_expired';
  END IF;

  -- One active wait overall: replace any previous wait on another
  -- trip, releasing its hold and offering the next person there.
  FOR v_prev IN
    SELECT id, trip_id, status, seats_needed FROM public.trip_waitlist
    WHERE user_id = v_uid AND status IN ('waiting', 'offered')
      AND trip_id <> p_trip_id
    FOR UPDATE
  LOOP
    UPDATE public.trip_waitlist
    SET status = 'cancelled', offer_expires_at = NULL, updated_at = now()
    WHERE id = v_prev.id;
    IF v_prev.status = 'offered' THEN
      UPDATE public.trips
      SET seats_available = LEAST(total_seats, seats_available + v_prev.seats_needed),
          updated_at = now()
      WHERE id = v_prev.trip_id;
      PERFORM public.offer_next_waitlisted(v_prev.trip_id);
    END IF;
  END LOOP;

  SELECT * INTO v_row FROM public.trip_waitlist
  WHERE user_id = v_uid AND trip_id = p_trip_id
    AND status IN ('waiting', 'offered')
  FOR UPDATE;
  IF FOUND THEN
    RETURN v_row;
  END IF;

  INSERT INTO public.trip_waitlist (trip_id, user_id, intent_id, seats_needed)
  VALUES (p_trip_id, v_uid, p_intent_id, p_seats)
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.join_waitlist(UUID, INT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_waitlist(UUID, INT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.leave_waitlist(p_trip_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_row public.trip_waitlist%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  SELECT * INTO v_row FROM public.trip_waitlist
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status IN ('waiting', 'offered')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_waiting';
  END IF;
  UPDATE public.trip_waitlist
  SET status = 'cancelled', offer_expires_at = NULL, updated_at = now()
  WHERE id = v_row.id;
  IF v_row.status = 'offered' THEN
    UPDATE public.trips
    SET seats_available = LEAST(total_seats, seats_available + v_row.seats_needed),
        updated_at = now()
    WHERE id = p_trip_id;
    PERFORM public.offer_next_waitlisted(p_trip_id);
  END IF;
  RETURN 'cancelled';
END;
$$;

REVOKE ALL ON FUNCTION public.leave_waitlist(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_waitlist(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_waitlist_offer(p_trip_id UUID)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_row public.trip_waitlist%ROWTYPE;
  v_participant public.trip_participants%ROWTYPE;
  v_destination TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_uid));
  PERFORM 1 FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  SELECT * INTO v_row FROM public.trip_waitlist
  WHERE trip_id = p_trip_id AND user_id = v_uid AND status = 'offered'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_active_offer';
  END IF;
  IF v_row.offer_expires_at <= now() THEN
    -- Pass it on, then tell the caller honestly. (Raising here would
    -- roll back the pass-on, so expire+offer in a subtransaction-safe
    -- way: do the work, return a marker via exception after commit is
    -- impossible — instead raise and let expire_waitlist_offers /
    -- the next seat-freeing event pass it on within a minute.)
    RAISE EXCEPTION 'offer_expired';
  END IF;

  SELECT destination_label INTO v_destination
  FROM public.trips WHERE id = p_trip_id;
  -- Release the hold, then book through the one true path with all
  -- checks (one-active, gender, blocks, driver verification, intent).
  UPDATE public.trips
  SET seats_available = LEAST(total_seats, seats_available + v_row.seats_needed),
      updated_at = now()
  WHERE id = p_trip_id;
  v_participant := public.reserve_trip_seat(
    p_trip_id, v_row.seats_needed, v_row.intent_id, v_destination, NULL);
  UPDATE public.trip_waitlist
  SET status = 'accepted', offer_expires_at = NULL, updated_at = now()
  WHERE id = v_row.id;
  RETURN v_participant;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_waitlist_offer(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_waitlist_offer(UUID) TO authenticated;

-- Sweep: pass expired offers to the next person; kill waiting rows on
-- closed trips. Returns trips processed.
CREATE OR REPLACE FUNCTION public.expire_waitlist_offers()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip_id UUID;
  v_count INTEGER := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('fareshare_expire_waitlist')) THEN
    RETURN 0;
  END IF;
  FOR v_trip_id IN
    SELECT DISTINCT w.trip_id
    FROM public.trip_waitlist w
    JOIN public.trips t ON t.id = w.trip_id
    WHERE (w.status = 'offered' AND w.offer_expires_at <= now())
       OR (w.status IN ('waiting', 'offered')
           AND (t.status <> 'matching' OR t.departure_window_end <= now()))
    LIMIT 50
  LOOP
    PERFORM public.offer_next_waitlisted(v_trip_id);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_waitlist_offers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expire_waitlist_offers() TO authenticated;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.schedule(
    'fareshare-expire-waitlist',
    '* * * * *',
    'SELECT public.expire_waitlist_offers()'
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron unavailable (%); waitlist expiry runs opportunistically', SQLERRM;
END;
$$;


-- leave_trip: identical to 20261217224500 plus waitlist offer hook
CREATE OR REPLACE FUNCTION public.leave_trip(p_trip_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
  v_trip public.trips%ROWTYPE;
  v_next TEXT;
  v_name TEXT;
  v_next_name TEXT;
  v_leaver_role TEXT;
  v_leaver_seats_reserved INTEGER;
  v_leaver_intent_id UUID;
  v_cancelled RECORD;
  v_restore_seats INTEGER := 0;
  v_notify_ids TEXT[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_uid));

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip_not_found';
  END IF;
  IF v_trip.status NOT IN ('matching', 'locked') THEN
    RAISE EXCEPTION 'trip_not_open';
  END IF;

  SELECT full_name INTO v_name FROM public.user_profiles WHERE user_id = v_uid;

  SELECT role, seats_reserved, intent_id
  INTO v_leaver_role, v_leaver_seats_reserved, v_leaver_intent_id
  FROM public.trip_participants
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status NOT IN ('cancelled', 'completed', 'no_show');

  -- Driverless carpool: without the driver there is no car, so the trip
  -- cannot transfer to a rider. Cancel trip + all active participants.
  IF v_trip.trip_mode = 'driver_carpool'
     AND (v_trip.creator_id = v_uid OR v_leaver_role = 'driver') THEN
    IF v_trip.creator_id <> v_uid AND v_leaver_role IS NULL THEN
      RAISE EXCEPTION 'not_a_member';
    END IF;
    -- Snapshot the riders being cancelled (everyone active except the
    -- departing driver) BEFORE any status flips, while the trip row
    -- lock is held. DISTINCT: duplicate participant rows must not
    -- double-notify.
    SELECT COALESCE(ARRAY_AGG(DISTINCT user_id), ARRAY[]::TEXT[])
    INTO v_notify_ids
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show');
    -- Restore every cancelled participant's intent (#852) while the
    -- active rows are still identifiable; the whole leave is one
    -- transaction, so nothing is visible until commit.
    FOR v_cancelled IN
      SELECT user_id, intent_id
      FROM public.trip_participants
      WHERE trip_id = p_trip_id
        AND intent_id IS NOT NULL
        AND status NOT IN ('cancelled', 'completed', 'no_show')
    LOOP
      PERFORM public.restore_intent_after_leave(
        v_cancelled.user_id, v_cancelled.intent_id);
    END LOOP;
    -- Cancel the TRIP first: push_on_participant_left re-reads the trip
    -- and no-ops when it is not matching/locked, so cancelling the
    -- riders below no longer fires a spurious 'left' notification to
    -- the departing driver for every rider (the old order did).
    UPDATE public.trips SET status = 'cancelled', updated_at = now()
    WHERE id = p_trip_id;
    UPDATE public.trip_participants
    SET status = 'cancelled', cancelled_at = now()
    WHERE trip_id = p_trip_id
      AND status NOT IN ('cancelled', 'completed', 'no_show');
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, v_uid, 'system',
      COALESCE(v_name, 'السائق') || ' خرج من الجروب، والمشوار اتلغى عشان مفيش عربية');
    -- The cancelled riders cannot read that system message (chat RLS
    -- needs an active participant row), so tell them directly:
    -- inbox + push via notify_push (exception-isolated there, so a
    -- push failure never rolls back the cancellation). Deep link to
    -- /trips/mine/ — the cancelled lobby is a dead end.
    IF CARDINALITY(v_notify_ids) > 0 THEN
      PERFORM public.notify_push(
        v_notify_ids,
        'المشوار اتلغى 🚫',
        COALESCE(v_name, 'السائق') || ' خرج من الجروب، ومشوار ' ||
          v_trip.destination_label || ' اتلغى عشان مفيش عربية. دوّر على مشوار تاني!',
        '/trips/mine/',
        'trip-' || p_trip_id,
        'trip_cancelled',
        p_trip_id
      );
    END IF;
    RETURN 'cancelled_driver_left';
  END IF;

  IF v_trip.creator_id = v_uid THEN
    SELECT user_id INTO v_next
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show')
    ORDER BY created_at ASC, id ASC
    LIMIT 1;

    IF v_leaver_role IS NOT NULL AND v_leaver_role IS DISTINCT FROM 'driver' THEN
      v_restore_seats := coalesce(v_leaver_seats_reserved, 0);
    END IF;

    UPDATE public.trip_participants
    SET status = 'cancelled', cancelled_at = now()
    WHERE trip_id = p_trip_id AND user_id = v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show');
    PERFORM public.restore_intent_after_leave(v_uid, v_leaver_intent_id);

    IF v_next IS NULL THEN
      UPDATE public.trips SET status = 'cancelled', updated_at = now()
      WHERE id = p_trip_id;
      RETURN 'cancelled_empty';
    END IF;

    SELECT full_name INTO v_next_name FROM public.user_profiles WHERE user_id = v_next;
    UPDATE public.trips
    SET creator_id = v_next,
        seats_available = LEAST(total_seats, seats_available + v_restore_seats),
        updated_at = now()
    WHERE id = p_trip_id;
    UPDATE public.trip_participants SET role = 'split_host'
    WHERE trip_id = p_trip_id AND user_id = v_next;

    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, v_next, 'system',
      COALESCE(v_name, 'صاحب الجروب') || ' خرج من الجروب، و' ||
      COALESCE(v_next_name, 'أقرب عضو') || ' بقى أدمن الجروب 👑');
    PERFORM public.offer_next_waitlisted(p_trip_id);
    RETURN 'transferred';
  END IF;

  IF v_leaver_role IS NOT NULL AND v_leaver_role IS DISTINCT FROM 'driver' THEN
    v_restore_seats := v_leaver_seats_reserved;
  END IF;

  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now()
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status NOT IN ('cancelled', 'completed', 'no_show');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;
  PERFORM public.restore_intent_after_leave(v_uid, v_leaver_intent_id);
  UPDATE public.trips
  SET seats_available = LEAST(total_seats, seats_available + v_restore_seats),
      updated_at = now()
  WHERE id = p_trip_id;
  INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
  VALUES (p_trip_id, v_uid, 'system',
    COALESCE(v_name, 'عضو') || ' خرج من الجروب');
  PERFORM public.offer_next_waitlisted(p_trip_id);
  RETURN 'left';
END;
$$;

-- remove_trip_participant: identical to 20261218040000 plus hook
CREATE OR REPLACE FUNCTION public.remove_trip_participant(
  p_trip_id UUID,
  p_user_id TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_trip public.trips%ROWTYPE;
  v_target public.trip_participants%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  -- Serialize against the target's own leave/reserve (same user lock).
  PERFORM pg_advisory_xact_lock(hashtext(p_user_id));

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip_not_found';
  END IF;
  IF v_trip.creator_id <> v_uid THEN
    RAISE EXCEPTION 'not_trip_creator';
  END IF;
  IF v_trip.status NOT IN ('matching', 'locked', 'boarding') THEN
    RAISE EXCEPTION 'trip_not_open';
  END IF;
  IF p_user_id = v_trip.creator_id THEN
    RAISE EXCEPTION 'cannot_remove_creator';
  END IF;

  SELECT * INTO v_target FROM public.trip_participants
  WHERE trip_id = p_trip_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_target.status NOT IN ('confirmed', 'arrived_meetup') THEN
    -- Boarded (or already closed) participants cannot be removed.
    RAISE EXCEPTION 'participant_not_removable';
  END IF;
  IF v_target.boarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'participant_not_removable';
  END IF;

  PERFORM public.restore_intent_after_leave(p_user_id, v_target.intent_id);
  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now(),
      cancellation_reason = 'removed_by_creator'
  WHERE id = v_target.id;
  IF v_target.role <> 'driver' THEN
    UPDATE public.trips
    SET seats_available = LEAST(total_seats,
                                seats_available + v_target.seats_reserved),
        updated_at = now()
    WHERE id = p_trip_id;
  END IF;
  INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
  VALUES (p_trip_id, v_uid, 'system',
    'منظم المشوار شال مشارك من الجروب، ومكانه بقى فاضي.');
  PERFORM public.notify_push(
    ARRAY[p_user_id],
    'اتشلت من مشوار',
    'منظم مشوار ' || v_trip.destination_label ||
      ' شالك من الجروب قبل التحرك. طلبك رجع للبحث لو لسه صالح، دوّر على مشوار تاني!',
    '/home?browse=1',
    'trip-' || p_trip_id,
    'trip_removed',
    p_trip_id
  );
  PERFORM public.offer_next_waitlisted(p_trip_id);
  RETURN 'removed';
END;
$$;

-- cancel_trip_internal: identical to 20261218010000 plus waitlist expiry
CREATE OR REPLACE FUNCTION public.cancel_trip_internal(
  p_trip_id UUID,
  p_actor_id TEXT,
  p_reason TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_notify_ids TEXT[];
  v_cancelled RECORD;
  v_title TEXT;
  v_body TEXT;
BEGIN
  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status = 'cancelled' THEN
    RETURN FALSE;
  END IF;

  -- Serialize against concurrent PIN boarding: board_trip_with_pin_status
  -- updates the participant row without locking the trip, so lock the
  -- participant rows here and re-check boarded status under the lock.
  -- A PIN update blocked on this lock re-evaluates its
  -- status='arrived_meetup' predicate after we commit and matches
  -- nothing once the row is cancelled.
  PERFORM 1 FROM public.trip_participants
  WHERE trip_id = p_trip_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_trip.creator_id
      AND status NOT IN ('cancelled', 'completed', 'no_show')
      AND (status = 'boarded' OR boarded_at IS NOT NULL)
  ) THEN
    RETURN FALSE;
  END IF;

  -- Snapshot who gets notified BEFORE status flips: every active
  -- participant except the actor who chose to cancel (for the sweep
  -- p_actor_id is NULL, so the creator is notified too).
  SELECT COALESCE(ARRAY_AGG(DISTINCT user_id), ARRAY[]::TEXT[])
  INTO v_notify_ids
  FROM public.trip_participants
  WHERE trip_id = p_trip_id
    AND (p_actor_id IS NULL OR user_id <> p_actor_id)
    AND status NOT IN ('cancelled', 'completed', 'no_show');

  -- Restore intents while active rows are still identifiable (#852).
  FOR v_cancelled IN
    SELECT user_id, intent_id
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND intent_id IS NOT NULL
      AND status NOT IN ('cancelled', 'completed', 'no_show')
  LOOP
    PERFORM public.restore_intent_after_leave(
      v_cancelled.user_id, v_cancelled.intent_id);
  END LOOP;

  -- Cancel the trip first (same ordering reason as leave_trip: the
  -- participant-left push trigger no-ops once the trip is cancelled).
  UPDATE public.trips SET status = 'cancelled', updated_at = now()
  WHERE id = p_trip_id;
  -- Waitlist dies with the trip (#957): no ghost notifications after.
  UPDATE public.trip_waitlist
  SET status = 'expired', offer_expires_at = NULL, updated_at = now()
  WHERE trip_id = p_trip_id AND status IN ('waiting', 'offered');
  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now(),
      cancellation_reason = p_reason
  WHERE trip_id = p_trip_id
    AND status NOT IN ('cancelled', 'completed', 'no_show');

  IF p_reason = 'stale_trip_expired' THEN
    v_title := 'المشوار اتقفل عشان مفيش نشاط';
    v_body := 'مشوار ' || v_trip.destination_label ||
      ' اتقفل تلقائيًا عشان فضل من غير أي نشاط. إنت دلوقتي حر تدوّر على مشوار تاني!';
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, v_trip.creator_id, 'system',
      'المشوار اتقفل تلقائيًا عشان فضل من غير نشاط، وكل المشاركين اتحرروا.');
  ELSE
    v_title := 'المشوار اتلغى';
    v_body := 'مشوار ' || v_trip.destination_label ||
      ' اتلغى قبل ما يتحرك. دوّر على مشوار تاني دلوقتي، طلبك رجع للبحث لو لسه صالح!';
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, COALESCE(p_actor_id, v_trip.creator_id), 'system',
      'المشوار اتلغى قبل التحرك، وكل المشاركين اتحرروا.');
  END IF;

  IF CARDINALITY(v_notify_ids) > 0 THEN
    PERFORM public.notify_push(
      v_notify_ids,
      v_title,
      v_body,
      '/home?browse=1',
      'trip-' || p_trip_id,
      'trip_cancelled',
      p_trip_id
    );
  END IF;
  RETURN TRUE;
END;
$$;

-- Internal canceller must never be directly callable by clients.
REVOKE ALL ON FUNCTION public.cancel_trip_internal(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

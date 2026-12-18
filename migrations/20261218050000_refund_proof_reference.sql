-- Refund proof/reference (issue #935, Agent 3).
--
-- Problem: markRefundSent flipped cancel_requested -> cancelled and
-- the guard stamped refund_sent_at with no transfer proof, no
-- InstaPay reference, and no driver confirm/dispute path. A refund
-- sent to a wrong number or never arrived still read "sent".
--
-- Fix: refund_reference / refund_proof_s3_key recorded by admin at
-- close (guard RAISEs refund_proof_required when money is owed and
-- neither is present), driver stamps refund_received_at or
-- refund_disputed_at on his own row, and a disputed refund can be
-- re-sent only as a documented admin action with a NEW
-- reference/proof (refund_send_count + reviewed_by record it).
-- Legacy rows keep null proof fields and stay confirmable/disputable.
-- Storage: the driver may read his own refund proof object; refund
-- proof keys join the referenced-key overwrite/delete guards.
-- No commission change: subscription remains the only revenue.

ALTER TABLE public.driver_subscriptions
  ADD COLUMN IF NOT EXISTS refund_reference TEXT,
  ADD COLUMN IF NOT EXISTS refund_proof_s3_key TEXT,
  ADD COLUMN IF NOT EXISTS refund_received_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_disputed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_send_count INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_driver_subscriptions_refund_proof_key
  ON public.driver_subscriptions (refund_proof_s3_key)
  WHERE refund_proof_s3_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_driver_subscriptions_refund_disputed
  ON public.driver_subscriptions (refund_disputed_at)
  WHERE refund_disputed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_driver_subscription_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_current_month DATE :=
    date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date;
  v_covering RECORD;
  v_coverage DATE;
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- A driver may only open a cycle for themselves, and only after
    -- document approval (driver_status='verified'). Admin may open one
    -- for a driver (e.g. cash received in person).
    IF NOT public.current_user_is_admin() THEN
      NEW.user_id := public.current_auth_user_id();
      IF NOT EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE user_id = NEW.user_id AND driver_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'driver_not_verified' USING ERRCODE = '23514';
      END IF;
      -- Publishability gate (2026-12-17): verified docs alone do not
      -- let a driver publish — he also needs a verified student
      -- account and a verified car. Selling the month before both
      -- exist burns paid days he cannot use. Student first (Gemini
      -- gate order: no student verification, no app at all).
      IF NOT EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE user_id = NEW.user_id AND student_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'student_not_verified' USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.vehicles
        WHERE driver_id = NEW.user_id
          AND verification_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
    END IF;
    -- No new cycle while a cancellation refund is unresolved
    -- (pr-watch 2026-12-15): the UI promises «الاشتراك من جديد بيفتح
    -- بعد ما الاسترداد يخلص», and admin confirm is already blocked
    -- behind a pending refund — but the insert itself was allowed,
    -- so a proof uploaded during/after a cancel (slow upload racing
    -- the cancel cascade, or a second tab) landed as a live
    -- proof_submitted row for a cancelled driver awaiting money.
    IF EXISTS (
      SELECT 1 FROM public.driver_subscriptions
      WHERE user_id = NEW.user_id
        AND status = 'cancel_requested'
    ) THEN
      RAISE EXCEPTION 'subscription_cancel_pending' USING ERRCODE = '23514';
    END IF;
    -- Renewal after a month ended: retire the stale active row so the
    -- per-month unique index lets the new cycle open. The UPDATE guard
    -- below permits exactly this active->expired transition.
    UPDATE public.driver_subscriptions
    SET status = 'expired'
    WHERE user_id = NEW.user_id
      AND status = 'active'
      AND expires_at IS NOT NULL
      AND expires_at < now();
    -- Coverage month is server-set. An active row covering now means
    -- this insert is next month's renewal, allowed only in the last
    -- 10 days of the paid month (no stacking prepaid months).
    SELECT expires_at INTO v_covering
    FROM public.driver_subscriptions
    WHERE user_id = NEW.user_id
      AND status = 'active'
      AND (starts_at IS NULL OR starts_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
    ORDER BY expires_at DESC NULLS FIRST
    LIMIT 1;
    IF FOUND THEN
      IF v_covering.expires_at IS NULL
         OR v_covering.expires_at > now() + interval '10 days' THEN
        RAISE EXCEPTION 'renewal_too_early' USING ERRCODE = '23514';
      END IF;
      NEW.coverage_month :=
        (date_trunc('month',
           v_covering.expires_at AT TIME ZONE 'Africa/Cairo')
         + interval '1 month')::date;
    ELSE
      NEW.coverage_month := v_current_month;
    END IF;
    NEW.amount_egp := 200;
    NEW.status := CASE
      WHEN NEW.proof_s3_key IS NOT NULL THEN 'proof_submitted'
      ELSE 'awaiting_payment'
    END;
    NEW.submitted_at := CASE
      WHEN NEW.proof_s3_key IS NOT NULL THEN now() ELSE NULL END;
    NEW.rejection_reason := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.starts_at := NULL;
    NEW.expires_at := NULL;
    NEW.cancel_requested_at := NULL;
    NEW.refund_instapay := NULL;
    NEW.refund_amount_egp := NULL;
    NEW.refund_days_remaining := NULL;
    NEW.refund_sent_at := NULL;
    NEW.refund_reference := NULL;
    NEW.refund_proof_s3_key := NULL;
    NEW.refund_received_at := NULL;
    NEW.refund_disputed_at := NULL;
    NEW.refund_send_count := 0;
    NEW.cancelled_at := NULL;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE
  NEW.id := OLD.id;
  NEW.user_id := OLD.user_id;
  NEW.amount_egp := OLD.amount_egp;
  NEW.created_at := OLD.created_at;
  NEW.coverage_month := OLD.coverage_month;
  NEW.updated_at := now();

  IF public.current_user_is_admin() THEN
    -- Refund destination correction (2026-12-17 audit): a typo'd
    -- InstaPay was uncorrectable in-app and the refund could go to a
    -- stranger. While cancel_requested, admin (or driver below) may
    -- correct ONLY the destination; it propagates to sibling cancel
    -- rows of the same user. Everything else stays pinned.
    IF OLD.status = 'cancel_requested'
       AND NEW.status = 'cancel_requested'
       AND NEW.refund_instapay IS NOT NULL
       AND length(btrim(NEW.refund_instapay)) >= 5
       AND btrim(NEW.refund_instapay) IS DISTINCT FROM OLD.refund_instapay THEN
      NEW.refund_instapay := btrim(NEW.refund_instapay);
      NEW.cancel_requested_at := OLD.cancel_requested_at;
      NEW.refund_amount_egp := OLD.refund_amount_egp;
      NEW.refund_days_remaining := OLD.refund_days_remaining;
      NEW.refund_sent_at := OLD.refund_sent_at;
      NEW.refund_reference := OLD.refund_reference;
      NEW.refund_proof_s3_key := OLD.refund_proof_s3_key;
      NEW.refund_received_at := OLD.refund_received_at;
      NEW.refund_disputed_at := OLD.refund_disputed_at;
      NEW.refund_send_count := OLD.refund_send_count;
      NEW.cancelled_at := OLD.cancelled_at;
      NEW.proof_s3_key := OLD.proof_s3_key;
      NEW.rejection_reason := OLD.rejection_reason;
      NEW.submitted_at := OLD.submitted_at;
      NEW.reviewed_by := OLD.reviewed_by;
      NEW.reviewed_at := OLD.reviewed_at;
      NEW.starts_at := OLD.starts_at;
      NEW.expires_at := OLD.expires_at;
      UPDATE public.driver_subscriptions
      SET refund_instapay = NEW.refund_instapay
      WHERE user_id = OLD.user_id AND id <> OLD.id
        AND status = 'cancel_requested'
        AND refund_instapay IS DISTINCT FROM NEW.refund_instapay;
      RETURN NEW;
    END IF;
    -- Refund amount/days are server-computed at cancel time; admin
    -- only marks the refund sent (destination correction above).
    NEW.cancel_requested_at := OLD.cancel_requested_at;
    NEW.refund_instapay := OLD.refund_instapay;
    NEW.refund_amount_egp := OLD.refund_amount_egp;
    NEW.refund_days_remaining := OLD.refund_days_remaining;
    -- Refund proof (issue #935): closing a refund with money owed
    -- requires the InstaPay reference and/or an uploaded transfer
    -- proof, enforced HERE so no client can mark money sent bare.
    -- A disputed refund may be re-sent only as this documented admin
    -- action with a NEW reference/proof; send_count + reviewed_by
    -- record the decision, so a second payment is never silent.
    IF NEW.status = 'cancelled'
       AND (OLD.status = 'cancel_requested'
            OR (OLD.status = 'cancelled'
                AND OLD.refund_disputed_at IS NOT NULL
                AND OLD.refund_received_at IS NULL)) THEN
      NEW.refund_reference :=
        nullif(btrim(coalesce(NEW.refund_reference, '')), '');
      NEW.refund_proof_s3_key :=
        nullif(btrim(coalesce(NEW.refund_proof_s3_key, '')), '');
      IF coalesce(OLD.refund_amount_egp, 0) > 0
         AND NEW.refund_reference IS NULL
         AND NEW.refund_proof_s3_key IS NULL THEN
        RAISE EXCEPTION 'refund_proof_required' USING ERRCODE = '23514';
      END IF;
      IF NEW.refund_reference IS NOT NULL
         AND (length(NEW.refund_reference) < 4
              OR length(NEW.refund_reference) > 64
              OR NEW.refund_reference !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$') THEN
        RAISE EXCEPTION 'refund_reference_invalid' USING ERRCODE = '23514';
      END IF;
      IF NEW.refund_proof_s3_key IS NOT NULL
         AND NEW.refund_proof_s3_key NOT LIKE
             'verifications/' || public.current_auth_user_id()
             || '/refund_proof-%' THEN
        RAISE EXCEPTION 'refund_proof_key_invalid' USING ERRCODE = '23514';
      END IF;
      IF OLD.status = 'cancelled'
         AND NEW.refund_reference IS NOT DISTINCT FROM OLD.refund_reference
         AND NEW.refund_proof_s3_key IS NOT DISTINCT FROM OLD.refund_proof_s3_key THEN
        RAISE EXCEPTION 'refund_proof_required' USING ERRCODE = '23514';
      END IF;
      NEW.refund_sent_at := now();
      NEW.cancelled_at := coalesce(OLD.cancelled_at, now());
      NEW.refund_received_at := NULL;
      NEW.refund_disputed_at := NULL;
      NEW.refund_send_count := coalesce(OLD.refund_send_count, 0) + 1;
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      RETURN NEW;
    END IF;
    NEW.refund_sent_at := OLD.refund_sent_at;
    NEW.refund_reference := OLD.refund_reference;
    NEW.refund_proof_s3_key := OLD.refund_proof_s3_key;
    NEW.refund_received_at := OLD.refund_received_at;
    NEW.refund_disputed_at := OLD.refund_disputed_at;
    NEW.refund_send_count := OLD.refund_send_count;
    NEW.cancelled_at := OLD.cancelled_at;
    IF NEW.status = 'active'
       AND OLD.status NOT IN ('awaiting_payment', 'proof_submitted', 'rejected', 'expired') THEN
      NEW.status := OLD.status;
      RETURN NEW;
    END IF;
    -- No activation while a refund is unresolved: a driver who
    -- cancelled must not get a renewal confirmed behind the refund.
    IF NEW.status = 'active' AND OLD.status <> 'active' AND EXISTS (
      SELECT 1 FROM public.driver_subscriptions
      WHERE user_id = OLD.user_id
        AND id <> OLD.id
        AND status = 'cancel_requested'
    ) THEN
      NEW.status := OLD.status;
      RETURN NEW;
    END IF;
    -- Admin confirms receipt: activation window is server-set from
    -- the row's coverage month (Africa/Cairo). A future renewal
    -- starts on the 1st of its month; a proof confirmed after its
    -- coverage month passed pays for the current month instead of
    -- expiring on the spot.
    IF NEW.status = 'active' AND OLD.status <> 'active' THEN
      -- Activation recheck (2026-12-17 audit): car/student/driver may
      -- have been re-pended or revoked after proof upload; activating
      -- then burns paid days the driver cannot publish with. RAISE
      -- keeps the proof pending; past-coverage bump below protects
      -- the month once verification lands.
      IF NOT EXISTS (SELECT 1 FROM public.user_profiles
                     WHERE user_id = OLD.user_id
                       AND student_status = 'verified') THEN
        RAISE EXCEPTION 'student_not_verified' USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.user_profiles
                     WHERE user_id = OLD.user_id
                       AND driver_status = 'verified') THEN
        RAISE EXCEPTION 'driver_not_verified' USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.vehicles
                     WHERE driver_id = OLD.user_id
                       AND verification_status = 'verified') THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
      v_coverage := coalesce(OLD.coverage_month, v_current_month);
      IF v_coverage < v_current_month THEN
        v_coverage := v_current_month;
      END IF;
      NEW.coverage_month := v_coverage;
      NEW.starts_at := greatest(
        now(),
        (v_coverage::timestamp AT TIME ZONE 'Africa/Cairo'));
      NEW.expires_at :=
        (((v_coverage + interval '1 month')::timestamp)
          AT TIME ZONE 'Africa/Cairo') - interval '1 second';
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      NEW.rejection_reason := NULL;
    ELSIF NEW.status = 'rejected' AND OLD.status <> 'rejected' THEN
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      NEW.starts_at := NULL;
      NEW.expires_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- System expiry transition (triggered by the renewal insert above):
  -- an active row past its month may only flip to expired, untouched
  -- otherwise.
  IF OLD.status = 'active' AND NEW.status = 'expired'
     AND OLD.expires_at IS NOT NULL AND OLD.expires_at < now() THEN
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.rejection_reason := OLD.rejection_reason;
    NEW.submitted_at := OLD.submitted_at;
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.starts_at := OLD.starts_at;
    NEW.expires_at := OLD.expires_at;
    NEW.cancel_requested_at := OLD.cancel_requested_at;
    NEW.refund_instapay := OLD.refund_instapay;
    NEW.refund_amount_egp := OLD.refund_amount_egp;
    NEW.refund_days_remaining := OLD.refund_days_remaining;
    NEW.refund_sent_at := OLD.refund_sent_at;
    NEW.refund_reference := OLD.refund_reference;
    NEW.refund_proof_s3_key := OLD.refund_proof_s3_key;
    NEW.refund_received_at := OLD.refund_received_at;
    NEW.refund_disputed_at := OLD.refund_disputed_at;
    NEW.refund_send_count := OLD.refund_send_count;
    NEW.cancelled_at := OLD.cancelled_at;
    RETURN NEW;
  END IF;

  -- Cancellation anytime with pro-rata refund (Taha, 2026-12-15):
  -- driver confirms + gives his InstaPay number; the refund is
  -- computed HERE from the paid month's dates (200 x remaining days
  -- / days in month, today through last paid day inclusive, Cairo),
  -- never client-chosen. Status leaves 'active' immediately, so no
  -- new driver trips can be published; live trips/chat untouched.
  -- A confirmed future renewal is cancelled with it (its own guard
  -- pass computes the full 200), and a pending renewal proof is
  -- closed as a zero-refund cancel_requested so the admin can check
  -- whether that money landed — never silently rejected.
  IF OLD.status = 'active' AND NEW.status = 'cancel_requested'
     AND NEW.refund_instapay IS NOT NULL
     AND length(btrim(NEW.refund_instapay)) >= 5 THEN
    DECLARE
      v_expiry_date DATE := (OLD.expires_at AT TIME ZONE 'Africa/Cairo')::date;
      v_today DATE := (now() AT TIME ZONE 'Africa/Cairo')::date;
      v_days_in_month INT := extract(day FROM (date_trunc('month', v_expiry_date) + interval '1 month' - interval '1 day'))::int;
      v_remaining INT := greatest(0, least(v_days_in_month, (v_expiry_date - v_today) + 1));
    BEGIN
      NEW.refund_instapay := btrim(NEW.refund_instapay);
      NEW.refund_days_remaining := v_remaining;
      NEW.refund_amount_egp := round(200 * v_remaining::numeric / v_days_in_month, 2);
      NEW.cancel_requested_at := now();
      NEW.refund_sent_at := NULL;
      NEW.refund_reference := NULL;
      NEW.refund_proof_s3_key := NULL;
      NEW.refund_received_at := NULL;
      NEW.refund_disputed_at := NULL;
      NEW.refund_send_count := 0;
      NEW.cancelled_at := NULL;
      NEW.proof_s3_key := OLD.proof_s3_key;
      NEW.rejection_reason := OLD.rejection_reason;
      NEW.submitted_at := OLD.submitted_at;
      NEW.reviewed_by := OLD.reviewed_by;
      NEW.reviewed_at := OLD.reviewed_at;
      NEW.starts_at := OLD.starts_at;
      NEW.expires_at := OLD.expires_at;
      UPDATE public.driver_subscriptions
      SET status = 'cancel_requested',
          refund_instapay = NEW.refund_instapay
      WHERE user_id = OLD.user_id
        AND id <> OLD.id
        AND status = 'active'
        AND starts_at IS NOT NULL
        AND starts_at > now();
      UPDATE public.driver_subscriptions
      SET status = 'cancel_requested',
          refund_instapay = NEW.refund_instapay
      WHERE user_id = OLD.user_id
        AND id <> OLD.id
        AND status IN ('awaiting_payment', 'proof_submitted')
        AND coverage_month IS NOT NULL
        AND coverage_month > v_current_month;
      RETURN NEW;
    END;
  END IF;

  -- Pending future renewal closed by the cancel cascade above (or the
  -- driver withdrawing it himself): zero refund recorded here; the
  -- admin checks the proof against received money before closing.
  IF OLD.status IN ('awaiting_payment', 'proof_submitted')
     AND NEW.status = 'cancel_requested'
     AND OLD.coverage_month IS NOT NULL
     AND OLD.coverage_month > v_current_month
     AND NEW.refund_instapay IS NOT NULL
     AND length(btrim(NEW.refund_instapay)) >= 5 THEN
    NEW.refund_instapay := btrim(NEW.refund_instapay);
    NEW.refund_amount_egp := 0;
    NEW.refund_days_remaining := 0;
    NEW.cancel_requested_at := now();
    NEW.refund_sent_at := NULL;
    NEW.refund_reference := NULL;
    NEW.refund_proof_s3_key := NULL;
    NEW.refund_received_at := NULL;
    NEW.refund_disputed_at := NULL;
    NEW.refund_send_count := 0;
    NEW.cancelled_at := NULL;
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.rejection_reason :=
      'تجديد اتقفل مع إلغاء الاشتراك — راجع وصول الفلوس قبل قفل الاسترداد';
    NEW.submitted_at := OLD.submitted_at;
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.starts_at := OLD.starts_at;
    NEW.expires_at := OLD.expires_at;
    RETURN NEW;
  END IF;

  -- Driver refund-destination correction (see admin branch above).
  IF OLD.status = 'cancel_requested'
     AND NEW.refund_instapay IS NOT NULL
     AND length(btrim(NEW.refund_instapay)) >= 5
     AND btrim(NEW.refund_instapay) IS DISTINCT FROM OLD.refund_instapay THEN
    NEW.status := OLD.status;
    NEW.refund_instapay := btrim(NEW.refund_instapay);
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.rejection_reason := OLD.rejection_reason;
    NEW.submitted_at := OLD.submitted_at;
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.starts_at := OLD.starts_at;
    NEW.expires_at := OLD.expires_at;
    NEW.cancel_requested_at := OLD.cancel_requested_at;
    NEW.refund_amount_egp := OLD.refund_amount_egp;
    NEW.refund_days_remaining := OLD.refund_days_remaining;
    NEW.refund_sent_at := OLD.refund_sent_at;
    NEW.refund_reference := OLD.refund_reference;
    NEW.refund_proof_s3_key := OLD.refund_proof_s3_key;
    NEW.refund_received_at := OLD.refund_received_at;
    NEW.refund_disputed_at := OLD.refund_disputed_at;
    NEW.refund_send_count := OLD.refund_send_count;
    NEW.cancelled_at := OLD.cancelled_at;
    UPDATE public.driver_subscriptions
    SET refund_instapay = NEW.refund_instapay
    WHERE user_id = OLD.user_id AND id <> OLD.id
      AND status = 'cancel_requested'
      AND refund_instapay IS DISTINCT FROM NEW.refund_instapay;
    RETURN NEW;
  END IF;

  -- Driver confirms or disputes refund receipt (issue #935). Own
  -- row only, exactly one of the two stamps, server-set time, every
  -- money/identity field pinned. Legacy sent rows (no reference)
  -- can still confirm/dispute — that is the honest follow-up path.
  IF OLD.status = 'cancelled'
     AND OLD.refund_sent_at IS NOT NULL
     AND OLD.refund_received_at IS NULL
     AND OLD.refund_disputed_at IS NULL
     AND OLD.user_id = public.current_auth_user_id()
     AND ((NEW.refund_received_at IS NOT NULL)
          <> (NEW.refund_disputed_at IS NOT NULL)) THEN
    NEW.status := OLD.status;
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.proof_sha256 := OLD.proof_sha256;
    NEW.rejection_reason := OLD.rejection_reason;
    NEW.submitted_at := OLD.submitted_at;
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.starts_at := OLD.starts_at;
    NEW.expires_at := OLD.expires_at;
    NEW.cancel_requested_at := OLD.cancel_requested_at;
    NEW.refund_instapay := OLD.refund_instapay;
    NEW.refund_amount_egp := OLD.refund_amount_egp;
    NEW.refund_days_remaining := OLD.refund_days_remaining;
    NEW.refund_sent_at := OLD.refund_sent_at;
    NEW.refund_reference := OLD.refund_reference;
    NEW.refund_proof_s3_key := OLD.refund_proof_s3_key;
    NEW.refund_send_count := OLD.refund_send_count;
    NEW.cancelled_at := OLD.cancelled_at;
    IF NEW.refund_received_at IS NOT NULL THEN
      NEW.refund_received_at := now();
      NEW.refund_disputed_at := NULL;
    ELSE
      NEW.refund_disputed_at := now();
      NEW.refund_received_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- Driver self-service: only (re)submit payment proof. Activation,
  -- expiry, coverage and review fields are admin/server territory.
  IF OLD.status IN ('awaiting_payment', 'rejected', 'proof_submitted')
     AND NEW.proof_s3_key IS NOT NULL
     AND NEW.proof_s3_key IS DISTINCT FROM OLD.proof_s3_key THEN
    -- No proof (re)submit while a refund is unresolved (2026-12-17
    -- audit): cancel cascade leaves rejected renewals behind, and a
    -- stale tab / direct API could flip one back to proof_submitted
    -- and trap another 200 EGP behind the refund.
    IF EXISTS (SELECT 1 FROM public.driver_subscriptions
               WHERE user_id = OLD.user_id
                 AND status = 'cancel_requested') THEN
      RAISE EXCEPTION 'subscription_cancel_pending' USING ERRCODE = '23514';
    END IF;
    -- Same publishability gate on proof (re)submit: a car/student
    -- revoked after the row opened must not restart the paid clock.
    IF NOT EXISTS (
      SELECT 1 FROM public.user_profiles
      WHERE user_id = OLD.user_id AND student_status = 'verified'
    ) THEN
      RAISE EXCEPTION 'student_not_verified' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.vehicles
      WHERE driver_id = OLD.user_id
        AND verification_status = 'verified'
    ) THEN
      RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
    END IF;
    NEW.status := 'proof_submitted';
    NEW.submitted_at := now();
    NEW.rejection_reason := NULL;
  ELSE
    NEW.status := OLD.status;
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.submitted_at := OLD.submitted_at;
    NEW.rejection_reason := OLD.rejection_reason;
  END IF;
  NEW.reviewed_by := OLD.reviewed_by;
  NEW.reviewed_at := OLD.reviewed_at;
  NEW.starts_at := OLD.starts_at;
  NEW.expires_at := OLD.expires_at;
  NEW.cancel_requested_at := OLD.cancel_requested_at;
  NEW.refund_instapay := OLD.refund_instapay;
  NEW.refund_amount_egp := OLD.refund_amount_egp;
  NEW.refund_days_remaining := OLD.refund_days_remaining;
  NEW.refund_sent_at := OLD.refund_sent_at;
  NEW.refund_reference := OLD.refund_reference;
  NEW.refund_proof_s3_key := OLD.refund_proof_s3_key;
  NEW.refund_received_at := OLD.refund_received_at;
  NEW.refund_disputed_at := OLD.refund_disputed_at;
  NEW.refund_send_count := OLD.refund_send_count;
  NEW.cancelled_at := OLD.cancelled_at;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.push_on_driver_subscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name TEXT;
  v_admins TEXT[];
  v_month_label TEXT;
  v_is_renewal BOOLEAN;
BEGIN
  SELECT full_name INTO v_name FROM public.user_profiles
  WHERE user_id = NEW.user_id;
  v_is_renewal := NEW.coverage_month IS NOT NULL
    AND NEW.coverage_month >
      date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date;
  v_month_label := CASE extract(month FROM NEW.coverage_month)::int
    WHEN 1 THEN 'يناير' WHEN 2 THEN 'فبراير' WHEN 3 THEN 'مارس'
    WHEN 4 THEN 'أبريل' WHEN 5 THEN 'مايو' WHEN 6 THEN 'يونيو'
    WHEN 7 THEN 'يوليو' WHEN 8 THEN 'أغسطس' WHEN 9 THEN 'سبتمبر'
    WHEN 10 THEN 'أكتوبر' WHEN 11 THEN 'نوفمبر' WHEN 12 THEN 'ديسمبر'
    ELSE 'الشهر الجاي'
  END;

  BEGIN
    -- Proof-key churn spam fix (2026-12-17 audit): notify admins only
    -- on INSERT or transition INTO proof_submitted. Replacing the
    -- screenshot while already pending no longer pushes/inboxes every
    -- admin per swap (unbounded via alternating keys before).
    IF NEW.status = 'proof_submitted'
       AND (TG_OP = 'INSERT'
            OR OLD.status IS DISTINCT FROM 'proof_submitted') THEN
      SELECT ARRAY(SELECT user_id FROM public.user_profiles
                   WHERE 'admin' = ANY(role_flags)
                     AND user_id <> NEW.user_id) INTO v_admins;
      IF v_admins IS NOT NULL AND array_length(v_admins, 1) IS NOT NULL THEN
        PERFORM public.notify_push(
          v_admins,
          CASE WHEN v_is_renewal
               THEN 'إثبات تجديد اشتراك سائق 💳'
               ELSE 'إثبات دفع اشتراك سائق 💳' END,
          COALESCE(v_name, 'سائق') ||
            CASE WHEN v_is_renewal
                 THEN ' دفع اشتراك شهر ' || v_month_label ||
                      ' بدري ورفع صورة تحويل الإنستاباي. أكّد الاستلام عشان الشهر الجاي يبقى جاهز من أوله.'
                 ELSE ' دفع اشتراك الشهر ورفع صورة تحويل الإنستاباي. أكّد الاستلام عشان اشتراكه يتفعّل.'
            END,
          '/admin/verifications/',
          'admin-subscription-pending',
          'subscription', NULL
        );
      END IF;
      RETURN NEW;
    END IF;

    -- Refund receipt dispute/confirm/re-send (issue #935): status
    -- stays 'cancelled', so these transitions notify before the
    -- status-change gate below. A dispute alerts every admin; a
    -- documented re-send tells the driver with the new reference.
    IF TG_OP = 'UPDATE'
       AND OLD.refund_disputed_at IS NULL
       AND NEW.refund_disputed_at IS NOT NULL THEN
      SELECT ARRAY(SELECT user_id FROM public.user_profiles
                   WHERE 'admin' = ANY(role_flags)
                     AND user_id <> NEW.user_id) INTO v_admins;
      IF v_admins IS NOT NULL AND array_length(v_admins, 1) IS NOT NULL THEN
        PERFORM public.notify_push(
          v_admins,
          'سائق بيقول الاسترداد موصلش 💸',
          COALESCE(v_name, 'سائق') ||
            ' أكّد إن باقي اشتراكه (' ||
            COALESCE(NEW.refund_amount_egp::text, '؟') ||
            ' جنيه) موصلوش. راجع رقم العملية وإثبات التحويل قبل أي إعادة إرسال.',
          '/admin/verifications/',
          'admin-subscription-refund-dispute',
          'subscription', NULL
        );
      END IF;
      RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.refund_received_at IS NULL
       AND NEW.refund_received_at IS NOT NULL THEN
      SELECT ARRAY(SELECT user_id FROM public.user_profiles
                   WHERE 'admin' = ANY(role_flags)
                     AND user_id <> NEW.user_id) INTO v_admins;
      IF v_admins IS NOT NULL AND array_length(v_admins, 1) IS NOT NULL THEN
        PERFORM public.notify_push(
          v_admins,
          'الاسترداد وصل واتأكد ✅',
          COALESCE(v_name, 'سائق') || ' أكّد استلام باقي اشتراكه (' ||
            COALESCE(NEW.refund_amount_egp::text, '؟') || ' جنيه).',
          '/admin/verifications/',
          'admin-subscription-refund-received',
          'subscription', NULL
        );
      END IF;
      RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.refund_disputed_at IS NOT NULL
       AND NEW.refund_disputed_at IS NULL
       AND NEW.status = 'cancelled'
       AND coalesce(NEW.refund_send_count, 0)
           > coalesce(OLD.refund_send_count, 0) THEN
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'بعتنا الاسترداد تاني 💸',
        'رجّعنا لك باقي اشتراك الشهر (' ||
          COALESCE(NEW.refund_amount_egp::text, '؟') || ' جنيه)' ||
          CASE WHEN NEW.refund_reference IS NOT NULL
               THEN '، رقم العملية ' || NEW.refund_reference || '.'
               ELSE '.' END ||
          ' شوف الإثبات في صفحة الاشتراك وأكّد الاستلام.',
        '/driver/subscription/',
        'subscription',
        'subscription', NULL
      );
      RETURN NEW;
    END IF;

    IF TG_OP <> 'UPDATE' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN
      RETURN NEW;
    END IF;

    IF NEW.status = 'active' THEN
      IF NEW.starts_at IS NOT NULL AND NEW.starts_at > now() THEN
        PERFORM public.notify_push(
          ARRAY[NEW.user_id],
          'اشتراك شهر ' || v_month_label || ' اتأكد ✅',
          'تم تأكيد دفع اشتراك شهر ' || v_month_label ||
            ' بدري. هيشتغل لوحده من أول الشهر، ومش هتقف ولا يوم.',
          '/driver/subscription/',
          'subscription',
          'subscription', NULL
        );
      ELSE
        PERFORM public.notify_push(
          ARRAY[NEW.user_id],
          'اشتراكك اتفعّل 🎉',
          'تم تأكيد دفع اشتراك الشهر. نزّل رحلتك وقت ما تكون طالع من الجامعة — الأجرة كلها ليك كاش من الركاب.',
          '/driver/subscription/',
          'subscription',
          'subscription', NULL
        );
      END IF;
    ELSIF NEW.status = 'rejected' THEN
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'إثبات الدفع ما اتقبلش',
        COALESCE(NULLIF(btrim(NEW.rejection_reason), ''),
                 'صورة التحويل مش واضحة.') ||
          ' ارفع صورة أوضح من صفحة الاشتراك وهنراجعها تاني.',
        '/driver/subscription/',
        'subscription',
        'subscription', NULL
      );
    ELSIF NEW.status = 'cancel_requested' THEN
      SELECT ARRAY(SELECT user_id FROM public.user_profiles
                   WHERE 'admin' = ANY(role_flags)
                     AND user_id <> NEW.user_id) INTO v_admins;
      IF v_admins IS NOT NULL AND array_length(v_admins, 1) IS NOT NULL THEN
        IF coalesce(NEW.refund_amount_egp, 0) = 0
           AND NEW.proof_s3_key IS NOT NULL THEN
          PERFORM public.notify_push(
            v_admins,
            'تجديد اتقفل مع إلغاء — راجع الفلوس 💸',
            COALESCE(v_name, 'سائق') ||
              ' لغى اشتراكه وكان رافع إثبات تجديد لشهر ' || v_month_label ||
              ' لسه ما اتأكدش. شوف صورة التحويل: لو الفلوس وصلت رجّعها له، وبعدين اقفل الاسترداد من قائمة الاشتراكات.',
            '/admin/verifications/',
            'admin-subscription-refund',
            'subscription', NULL
          );
        ELSE
          PERFORM public.notify_push(
            v_admins,
            'سائق لغى اشتراكه — استرداد مستني 💸',
            COALESCE(v_name, 'سائق') || ' لغى اشتراكه، وباقي الشهر (' ||
              COALESCE(NEW.refund_amount_egp::text, '؟') ||
              ' جنيه) لازم يرجع له إنستاباي. الرقم في قائمة الاشتراكات.',
            '/admin/verifications/',
            'admin-subscription-refund',
            'subscription', NULL
          );
        END IF;
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'باقي الشهر اتبعت لك 💸',
        'رجّعنا لك باقي اشتراك الشهر (' ||
          COALESCE(NEW.refund_amount_egp::text, '؟') ||
          ' جنيه) على إنستاباي اللي كتبته' ||
          CASE WHEN NEW.refund_reference IS NOT NULL
               THEN '، رقم العملية ' || NEW.refund_reference || '.'
               ELSE '.' END ||
          ' شوف الإثبات وأكّد الاستلام من صفحة الاشتراك.',
        '/driver/subscription/',
        'subscription',
        'subscription', NULL
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- a notification failure never blocks the subscription write
  END;
  RETURN NEW;
END;
$$;



-- Storage: driver reads his own refund proof (admin uploaded it under
-- the admin folder); referenced refund proof keys cannot be
-- overwritten or deleted. Mirrors supabase/02_storage.sql.
DROP POLICY IF EXISTS fareshare_uploads_select ON storage.objects;
CREATE POLICY fareshare_uploads_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (
    (storage.foldername(name))[2] = auth.uid()::text
    OR public.caller_is_admin()
    OR private.can_read_avatar(name)
    OR EXISTS (
      SELECT 1 FROM public.driver_subscriptions ds
      WHERE ds.refund_proof_s3_key = name
        AND ds.user_id = auth.uid()::text
    )
  )
);

DROP POLICY IF EXISTS fareshare_uploads_insert ON storage.objects;
CREATE POLICY fareshare_uploads_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[1] IN ('verifications','avatars')
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds
    WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
  AND public.storage_quota_ok(name, metadata)
);

DROP POLICY IF EXISTS fareshare_uploads_update ON storage.objects;
CREATE POLICY fareshare_uploads_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
)
WITH CHECK (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds
    WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
  AND public.storage_quota_ok(name, metadata)
);

DROP POLICY IF EXISTS fareshare_uploads_delete ON storage.objects;
CREATE POLICY fareshare_uploads_delete ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_profiles up WHERE up.avatar_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds
    WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
);

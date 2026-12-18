-- 2026-12-18 — Agent 2, Squad 1 (issue #951): in-trip SOS + safe trip
-- sharing via a temporary, revocable link.
--
-- Verified on origin/main before this change: there was no SOS and no
-- trip-sharing UI anywhere in src/. The only sharing primitive was
-- get_trip_by_share_token (20261210050000), granted to anon, keyed on
-- the trip's permanent share_token, returning destination/status/window
-- forever — including after the trip completed or was cancelled, with
-- no expiry, revocation, or rotation, and no public page consuming it.
--
-- Fix:
-- 1. trip_share_links: one row per share link a trip member creates.
--    Only the SHA-256 hash of the 192-bit token is stored; the raw
--    token is returned once by create_trip_share_link. Creating a new
--    link revokes the creator's previous link for that trip (rotation
--    in one tap), revoke_trip_share_link kills it immediately, every
--    link has a hard expiry cap, and get_shared_trip additionally
--    requires the trip to still be active — so a link dies on its own
--    the moment the trip ends, even before its expiry. A trigger also
--    stamps revoked_at when the trip completes/cancels.
-- 2. get_shared_trip (anon, by token hash) returns only the minimum a
--    trusted contact needs: status, destination area label, departure
--    window, meetup name, and for driver trips the driver's first name
--    + car make/model/color and the fresh live position while the trip
--    is live. Never phone, documents, plate, exact destination point,
--    or other passengers. Live position stays driver-trip-only, same
--    freshness/status window as the member read policy (#950).
-- 3. send_trip_sos: a trip member (creator or active participant) on
--    an active trip files an immediate critical safety report with
--    trip context + last known location (caller-supplied fix, else the
--    driver's fresh live position) and notifies every admin through
--    the existing notify_push inbox+push path. Non-members are
--    rejected. Repeat taps within 2 minutes return the same report
--    instead of flooding triage; the 5-per-24h report cap never blocks
--    an SOS because the insert runs inside this definer RPC.
-- 4. The legacy get_trip_by_share_token is restricted to still-active
--    trips inside their window and its anon grant is revoked; the new
--    revocable links above are the only public sharing path.

-- SOS is its own report category so admin triage can tell it apart.
ALTER TABLE public.safety_reports
  DROP CONSTRAINT safety_reports_category_check;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT safety_reports_category_check
  CHECK (category IN ('no_show', 'unsafe_driving', 'harassment',
                      'fare_dispute', 'vehicle_mismatch', 'other',
                      'data_request', 'sos'));

CREATE TABLE IF NOT EXISTS public.trip_share_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES public.user_profiles(user_id)
    ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trip_share_links_trip_creator
  ON public.trip_share_links (trip_id, created_by)
  WHERE revoked_at IS NULL;

-- No direct table access for anyone: rows are written/read only inside
-- the SECURITY DEFINER RPCs below, keyed by caller or by token hash.
ALTER TABLE public.trip_share_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_share_links FROM PUBLIC, anon, authenticated;

-- Membership gate shared by the member RPCs: the creator, or an active
-- participant. Mirrors the live-tracking member definition (#950).
CREATE OR REPLACE FUNCTION public.trip_share_caller_is_member(p_trip_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_auth_user_id() IS NOT NULL
     AND (
       EXISTS (
         SELECT 1 FROM public.trips t
         WHERE t.id = p_trip_id
           AND t.creator_id = public.current_auth_user_id()
       )
       OR public.check_trip_participant(
            p_trip_id,
            public.current_auth_user_id(),
            ARRAY['confirmed', 'arrived_meetup', 'boarded']
          )
     );
$$;
REVOKE ALL ON FUNCTION public.trip_share_caller_is_member(UUID)
  FROM PUBLIC, anon, authenticated;

-- Create (or rotate) the caller's share link for a trip. Returns the
-- raw token exactly once; only its hash is stored.
CREATE OR REPLACE FUNCTION public.create_trip_share_link(p_trip_id UUID)
RETURNS TABLE (token TEXT, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
  v_trip public.trips;
  v_token TEXT;
  v_expires TIMESTAMPTZ;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF NOT public.trip_share_caller_is_member(p_trip_id) THEN
    RAISE EXCEPTION 'not_trip_member' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id;
  IF v_trip.status NOT IN ('matching', 'locked', 'boarding', 'in_progress')
     OR (v_trip.status IN ('matching', 'locked')
         AND v_trip.departure_window_end <= now()) THEN
    RAISE EXCEPTION 'trip_not_active' USING ERRCODE = '23514';
  END IF;

  -- Rotation: the caller's previous live link for this trip dies now.
  UPDATE public.trip_share_links
  SET revoked_at = now()
  WHERE trip_id = p_trip_id
    AND created_by = v_caller
    AND revoked_at IS NULL;

  v_token := encode(extensions.gen_random_bytes(24), 'hex');
  -- Hard cap 12h; normally the link dies earlier, when the trip ends
  -- (status check in get_shared_trip + revoke trigger below).
  v_expires := LEAST(
    now() + interval '12 hours',
    GREATEST(v_trip.departure_window_end, now()) + interval '3 hours'
  );
  INSERT INTO public.trip_share_links
    (trip_id, created_by, token_hash, expires_at)
  VALUES (
    p_trip_id,
    v_caller,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_expires
  );
  RETURN QUERY SELECT v_token, v_expires;
END;
$$;
REVOKE ALL ON FUNCTION public.create_trip_share_link(UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_trip_share_link(UUID)
  TO authenticated;

-- One-tap revoke of the caller's own live link(s) for a trip.
CREATE OR REPLACE FUNCTION public.revoke_trip_share_link(p_trip_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
  v_count INT;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.trip_share_links
  SET revoked_at = now()
  WHERE trip_id = p_trip_id
    AND created_by = v_caller
    AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_trip_share_link(UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_trip_share_link(UUID)
  TO authenticated;

-- Public read for whoever holds the link. Expired, revoked, unknown,
-- or finished-trip tokens all return zero rows — the page shows one
-- clean "link expired" state with no data and no oracle distinction.
CREATE OR REPLACE FUNCTION public.get_shared_trip(p_token TEXT)
RETURNS TABLE (
  status TEXT,
  destination_label TEXT,
  meetup_name TEXT,
  departure_window_start TIMESTAMPTZ,
  departure_window_end TIMESTAMPTZ,
  driver_first_name TEXT,
  vehicle_label TEXT,
  live_lat DOUBLE PRECISION,
  live_lng DOUBLE PRECISION,
  live_state TEXT,
  live_updated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    t.status,
    t.destination_label,
    mp.name,
    t.departure_window_start,
    t.departure_window_end,
    CASE WHEN t.trip_mode = 'driver_carpool'
         THEN split_part(up.full_name, ' ', 1) END,
    CASE WHEN t.trip_mode = 'driver_carpool'
         THEN NULLIF(btrim(concat_ws(' ',
                t.vehicle_color, t.vehicle_make, t.vehicle_model)), '')
    END,
    pos.lat,
    pos.lng,
    pos.state,
    pos.updated_at,
    link.expires_at
  FROM public.trip_share_links link
  JOIN public.trips t ON t.id = link.trip_id
  LEFT JOIN public.campus_meetup_points mp ON mp.id = t.meetup_point_id
  LEFT JOIN public.user_profiles up ON up.user_id = t.creator_id
  LEFT JOIN public.trip_live_positions pos
    ON pos.trip_id = t.id
   AND t.trip_mode = 'driver_carpool'
   AND pos.user_id = t.creator_id
   AND pos.updated_at > now() - interval '15 minutes'
   AND (
     t.status IN ('boarding', 'in_progress')
     OR (t.status IN ('matching', 'locked')
         AND t.departure_window_end > now())
   )
  WHERE p_token ~ '^[0-9a-f]{48}$'
    AND link.token_hash =
        encode(extensions.digest(p_token, 'sha256'), 'hex')
    AND link.revoked_at IS NULL
    AND link.expires_at > now()
    AND t.status IN ('matching', 'locked', 'boarding', 'in_progress')
    AND NOT (t.status IN ('matching', 'locked')
             AND t.departure_window_end <= now());
$$;
REVOKE ALL ON FUNCTION public.get_shared_trip(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_trip(TEXT)
  TO anon, authenticated;

-- A link also dies in the same transaction that ends the trip.
CREATE OR REPLACE FUNCTION public.revoke_share_links_on_trip_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('cancelled', 'completed')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.trip_share_links
    SET revoked_at = now()
    WHERE trip_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_share_links_on_trip_end()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trips_revoke_share_links_on_end ON public.trips;
CREATE TRIGGER trips_revoke_share_links_on_end
AFTER UPDATE OF status ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.revoke_share_links_on_trip_end();

-- In-trip SOS. Members only, active trips only. Files a critical
-- safety report with trip context + last known location and notifies
-- every admin (inbox + push) via the existing notify_push path.
CREATE OR REPLACE FUNCTION public.send_trip_sos(
  p_trip_id UUID,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
  v_trip public.trips;
  v_report_id UUID;
  v_lat DOUBLE PRECISION := p_lat;
  v_lng DOUBLE PRECISION := p_lng;
  v_admins TEXT[];
  v_location TEXT;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF NOT public.trip_share_caller_is_member(p_trip_id) THEN
    RAISE EXCEPTION 'not_trip_member' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id;
  IF v_trip.status NOT IN ('matching', 'locked', 'boarding', 'in_progress')
     OR (v_trip.status IN ('matching', 'locked')
         AND v_trip.departure_window_end <= now()) THEN
    RAISE EXCEPTION 'trip_not_active' USING ERRCODE = '23514';
  END IF;
  IF v_lat IS NOT NULL AND (v_lat < -90 OR v_lat > 90) THEN
    v_lat := NULL;
  END IF;
  IF v_lng IS NOT NULL AND (v_lng < -180 OR v_lng > 180) THEN
    v_lng := NULL;
  END IF;
  IF v_lat IS NULL OR v_lng IS NULL THEN
    -- Fall back to the driver's fresh live position, if any.
    SELECT pos.lat, pos.lng INTO v_lat, v_lng
    FROM public.trip_live_positions pos
    WHERE pos.trip_id = p_trip_id
      AND v_trip.trip_mode = 'driver_carpool'
      AND pos.updated_at > now() - interval '15 minutes';
  END IF;

  -- Repeat taps in a panic must not flood triage: return the report
  -- filed moments ago instead of creating duplicates.
  SELECT id INTO v_report_id
  FROM public.safety_reports
  WHERE trip_id = p_trip_id
    AND reporter_id = v_caller
    AND category = 'sos'
    AND created_at > now() - interval '2 minutes'
  ORDER BY created_at DESC
  LIMIT 1;
  IF v_report_id IS NOT NULL THEN
    RETURN v_report_id;
  END IF;

  v_location := CASE
    WHEN v_lat IS NOT NULL AND v_lng IS NOT NULL
    THEN ' آخر موقع معروف: ' || round(v_lat::numeric, 6)::text
         || ', ' || round(v_lng::numeric, 6)::text
         || ' (https://maps.google.com/?q='
         || round(v_lat::numeric, 6)::text || ','
         || round(v_lng::numeric, 6)::text || ')'
    ELSE ' مفيش موقع متاح وقت الإرسال.'
  END;

  INSERT INTO public.safety_reports
    (trip_id, reporter_id, category, severity, description, status)
  VALUES (
    p_trip_id,
    v_caller,
    'sos',
    'critical',
    'SOS من داخل الرحلة (الحالة: ' || v_trip.status
      || '، الوجهة: ' || v_trip.destination_label || ').'
      || v_location,
    'open'
  )
  RETURNING id INTO v_report_id;

  SELECT ARRAY(
    SELECT user_id FROM public.user_profiles
    WHERE 'admin' = ANY(role_flags)
  ) INTO v_admins;
  IF v_admins IS NOT NULL AND array_length(v_admins, 1) IS NOT NULL THEN
    PERFORM public.notify_push(
      v_admins,
      'SOS من رحلة جارية',
      'طالب بعت SOS من داخل رحلة. افتح بلاغات الأمان دلوقتي.',
      '/admin/verifications/',
      'sos-' || v_report_id::text,
      'sos',
      p_trip_id
    );
  END IF;
  RETURN v_report_id;
END;
$$;
REVOKE ALL ON FUNCTION public.send_trip_sos(UUID, DOUBLE PRECISION, DOUBLE PRECISION)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_trip_sos(UUID, DOUBLE PRECISION, DOUBLE PRECISION)
  TO authenticated;

-- Legacy permanent-token RPC: never again for a finished/cancelled or
-- window-expired trip, and no longer anon-callable at all. The
-- revocable links above replace it as the public sharing path.
CREATE OR REPLACE FUNCTION public.get_trip_by_share_token(p_token text)
RETURNS TABLE (
  id uuid,
  destination_label text,
  status text,
  departure_window_start timestamptz,
  departure_window_end timestamptz,
  meetup_point_id uuid
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    t.id,
    t.destination_label,
    t.status,
    t.departure_window_start,
    t.departure_window_end,
    t.meetup_point_id
  FROM public.trips t
  WHERE t.share_token = p_token
    AND t.status IN ('matching', 'locked', 'boarding', 'in_progress')
    AND NOT (t.status IN ('matching', 'locked')
             AND t.departure_window_end <= now());
$$;
REVOKE ALL ON FUNCTION public.get_trip_by_share_token(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_by_share_token(text)
  TO authenticated;

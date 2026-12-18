-- Safety RPC concurrency locks (remy-work 2026-12-18 17:29, fresh
-- audit hunt; Gemini web2api upstream 401 known/reported, NO
-- copy/design change; Issues untouched).
--
-- send_trip_sos (20261218170000) dedupes repeat taps within
-- 2 minutes by SELECT-then-INSERT with no lock, and
-- create_trip_share_link revokes the caller's previous live links
-- then inserts (rotation) with no lock and a NON-unique live-link
-- index. The client busyRef serializes one tab only; parallel
-- direct-API calls bypass both invariants:
--   * SOS: N concurrent calls all pass the dedupe SELECT, insert N
--     critical safety_reports and fire N admin inbox+push
--     notifications -- past the 2-minute dedupe and past the
--     5-per-24h report cap (the insert runs inside this definer
--     RPC, so guard_safety_report_insert's cap never sees it).
--   * Share link: N concurrent creates each revoke only links
--     committed before them, then all insert -- N simultaneously
--     live links, so a link the member believes was rotated away
--     (or shared then replaced) keeps exposing driver first
--     name/car/live position until expiry or trip end.
-- Same class as the PIN parallel brute-force fix (20261217120000).
--
-- Fix: pg_advisory_xact_lock(hashtext(caller), hashtext(trip_id))
-- at the top of both RPCs, after the auth check. Bodies otherwise
-- verbatim from 20261218170000; grants re-asserted. A unique
-- partial index was rejected for share links: rotation revokes
-- then inserts in one transaction, so an index would need the
-- revoke to commit first -- the lock is the minimal correct
-- serialization and matches board_trip_with_pin_status.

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
  -- Serialize rotation per (caller, trip): parallel creates otherwise
  -- each revoke only the links committed before them and all insert,
  -- leaving multiple simultaneously-live links (2026-12-18 audit).
  PERFORM pg_advisory_xact_lock(hashtext(v_caller), hashtext(p_trip_id::text));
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
  -- Serialize per (caller, trip): the 2-minute dedupe below is
  -- SELECT-then-INSERT, so parallel calls otherwise all pass it and
  -- flood triage + admin push (2026-12-18 audit; PIN-board pattern).
  PERFORM pg_advisory_xact_lock(hashtext(v_caller), hashtext(p_trip_id::text));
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

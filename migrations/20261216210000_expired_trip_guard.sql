-- 2026-12-16 — Remy (pr-watch59 audit; Gemini 3.1 Pro Q1 TRUE,
-- GO-WITH-EDITS) — an expired trip must not block publishing forever.
--
-- Trips publish with a now..now+30min departure window and nothing ever
-- expires/completes a normal trip, so yesterday's trip stays 'matching'
-- forever. guard_one_active_trip() blocked on status alone, ignoring
-- departure_window_end — while HomeClient and /trips/mine already treat
-- a matching/locked trip whose window ended as past/hidden. Result: a
-- subscribed driver could not publish on day two («عندك رحلة شغالة
-- دلوقتي») pointing at a group the app no longer shows as active; the
-- only workaround was leaving yesterday's lobby, which cancels it and
-- notifies yesterday's riders.
--
-- Fix mirrors the client semantics exactly: matching/locked trips whose
-- departure_window_end has passed no longer block creation.
-- boarding/in_progress still block regardless of the window (live trip
-- past pickup time), and departure_window_end is TIMESTAMPTZ NOT NULL
-- so the now() comparison has no timezone skew. Advisory lock key and
-- exception text unchanged (client error mapping depends on it).
CREATE OR REPLACE FUNCTION public.guard_one_active_trip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.creator_id));

  IF EXISTS (
    SELECT 1
    FROM public.trips t
    WHERE t.creator_id = NEW.creator_id
      AND (
        t.status IN ('boarding', 'in_progress')
        OR (
          t.status IN ('matching', 'locked')
          AND t.departure_window_end > now()
        )
      )
  ) THEN
    RAISE EXCEPTION 'You already have an active trip';
  END IF;

  RETURN NEW;
END;
$$;

-- Round 19 (2026-12-10): public track links broke for anonymous visitors
-- once a trip left 'matching' — the anon trips SELECT policy only allows
-- status = 'matching', so /trips/track/[token] showed "اللينك مش صالح"
-- exactly when tracking matters most (locked / boarding / in_progress /
-- completed). Proven live in R19: anon read of a cancelled trip by its
-- share_token returned 0 rows.
--
-- A SECURITY DEFINER function keyed on the 128-bit share_token is the safe
-- fix: anon can only ever read ONE trip, and only by knowing its exact
-- token (gen_random_bytes(16) hex — not guessable). It returns only the
-- columns the track page displays — no creator/rider ids, no pricing, no
-- gender policy. The anon matching-trips policy is INTENTIONALLY kept:
-- public browsing of open trips is a promised feature (landing "شوف
-- الرحلات الأول"); deleting it would break the guest home list.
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
  WHERE t.share_token = p_token;
$$;

GRANT EXECUTE ON FUNCTION public.get_trip_by_share_token(text) TO anon, authenticated;

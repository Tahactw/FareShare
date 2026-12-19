-- Server-maintained value CHECKs (pr-watch 2026-12-19 02:55, fresh
-- audit hunt, no open PRs, no recent dash/agent4 branches; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design
-- change; Issues untouched).
--
-- Live catalog probe: these server-maintained columns were the last
-- numeric/format invariants held only by guard/RPC bodies, with no
-- CHECK behind them:
--
-- 1. user_profiles.rating_avg / rating_count / no_show_count:
--    insert guard forces 5.00/0/0, update guard pins all three to
--    OLD, recompute trigger writes avg-of-stars (stars are 1..5)
--    and a COUNT(*), removal RPC increments no_show_count. Nothing
--    at the table level stops a guard edit/bypass (or a service-role
--    script) storing rating_avg 9.99 (NUMERIC(3,2) allows it) or a
--    negative count, which then feeds matching scores and the
--    driver trust card. Live: 4 profiles, 0 out of range.
--
-- 2. trips.boarding_pin: guard_trip_write server-generates
--    (1000 + floor(random()*9000))::text on insert and pins it on
--    update; the column is only CHAR(4). A non-digit PIN stored
--    through any guard bypass bricks boarding verification (the
--    rider types digits). Live: 3 trips, all 4-digit.
--
-- 3. trip_share_links.token_hash: create_trip_share_link stores
--    encode(digest(token,'sha256'),'hex') — always 64 lowercase
--    hex — and get_shared_trip matches exactly that form. The
--    column itself accepts any text. Live: 0 share links.
--
-- Fix: CHECKs at exactly those server-maintained forms. Existing
-- rows validate; every legitimate write path already stores them.
-- trips.share_token deliberately excluded: 2 of 3 live rows still
-- carry the pre-server-gen client UUID form and the column is
-- unreadable/legacy (get_trip_by_share_token retired), so a format
-- CHECK there would need a token rotation, not just a constraint.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_rating_avg_range;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_rating_avg_range
  CHECK (rating_avg BETWEEN 0 AND 5);

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_rating_count_nonneg;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_rating_count_nonneg
  CHECK (rating_count >= 0);

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_no_show_count_nonneg;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_no_show_count_nonneg
  CHECK (no_show_count >= 0);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_boarding_pin_format;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_boarding_pin_format
  CHECK (boarding_pin ~ '^[1-9][0-9]{3}$');

ALTER TABLE public.trip_share_links
  DROP CONSTRAINT IF EXISTS chk_share_links_token_hash_format;
ALTER TABLE public.trip_share_links
  ADD CONSTRAINT chk_share_links_token_hash_format
  CHECK (token_hash ~ '^[0-9a-f]{64}$');

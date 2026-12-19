-- Trip share-token format CHECK + legacy rotation
-- (pr-watch 2026-12-19 19:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Deferred item from 20261219070000: trips.share_token was
-- deliberately excluded from the server-maintained value
-- CHECKs because 2 of 3 live rows still carried the
-- pre-server-gen client UUID form and a format CHECK needed
-- a token rotation, not just a constraint. That rotation is
-- safe now and was verified 2026-12-19: guard_trip_write
-- server-generates encode(gen_random_bytes(16), 'hex')
-- (32 lowercase hex) on every insert before the admin/service
-- bypass and pins the token on non-admin update; clients hold
-- INSERT-only column privilege (no SELECT/UPDATE grant for
-- anon/authenticated) and never read it back; the legacy
-- get_trip_by_share_token RPC is retired (EXECUTE revoked
-- from PUBLIC/anon/authenticated, live probe both false).
-- So no live reader can observe a rotated value.
--
-- Without the CHECK, an admin/service bypass UPDATE (the
-- guard returns NEW untouched for postgres/service_role/
-- admin) or a future guard replacement could store a short
-- guessable token -- the exact form the server generation
-- exists to prevent if the column grant or RPC is ever
-- widened again. Live probe: 3 trips, 1 already 32-hex,
-- 2 legacy 36-char, 3 distinct.
--
-- Fix: rotate every non-32-hex token to a fresh server-form
-- value (postgres UPDATE passes the guard bypass, so the
-- pin does not revert it; no status/creator trigger fires),
-- then pin the format at the table like boarding_pin.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

UPDATE public.trips
   SET share_token = encode(extensions.gen_random_bytes(16), 'hex')
 WHERE share_token !~ '^[0-9a-f]{32}$';

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_share_token_format;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_share_token_format
  CHECK (share_token ~ '^[0-9a-f]{32}$');

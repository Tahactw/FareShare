-- Boarding PIN lock-window coherence (pr-watch 2026-12-19 23:25,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini via API CLI flash-lite after
-- Hydrogen 503, its rolling-lock concern audited against code
-- -- while locked the RPC returns 'locked' before any upsert,
-- so updated_at never moves during a lock -- NO copy/design
-- change; Issues untouched).
--
-- A boarding PIN lockout is exactly 15 minutes:
-- board_trip_with_pin_status is the sole writer of
-- boarding_pin_attempts (table revoked from anon/authenticated)
-- and its wrong-PIN upsert sets locked_until = now() +
-- 15 minutes with updated_at = now() in the same statement
-- when attempts reaches 5, NULL below that; while locked it
-- returns before incrementing. But the table only pins
-- (locked_until IS NOT NULL) = (attempts >= 5), so a
-- postgres/service bypass write or writer replacement could
-- store a lock expiring years later -- the participant can
-- never board that trip, and the 7-day stale-row cleanup
-- keys on updated_at, which the same write controls.
--
-- Fix: one CHECK at exactly the writer form -- a stored lock
-- ends exactly 15 minutes after its updated_at (now() is one
-- transaction timestamp, so the writer's two stamps always
-- differ by exactly the interval; concurrent wrong PINs
-- racing the lock each restamp both together). Existing rows
-- validate (live probe 2026-12-19: 0 rows).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.boarding_pin_attempts
  DROP CONSTRAINT IF EXISTS chk_boarding_pin_lock_window;
ALTER TABLE public.boarding_pin_attempts
  ADD CONSTRAINT chk_boarding_pin_lock_window
  CHECK (
    locked_until IS NULL
    OR locked_until = updated_at + interval '15 minutes'
  );

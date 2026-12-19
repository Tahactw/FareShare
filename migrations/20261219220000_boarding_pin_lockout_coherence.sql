-- Boarding PIN lockout coherence (pr-watch 2026-12-19 08:25,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- The PIN brute-force lockout pairing lived only in the writer:
-- board_trip_with_pin_status is the sole writer of
-- boarding_pin_attempts (table is revoked from anon/authenticated)
-- and it only ever stores attempts >= 1 with locked_until set
-- exactly when attempts reaches 5 (15-minute lock; an expired
-- lock resets the count to 1 with locked_until NULL, and while
-- locked the RPC returns 'locked' before incrementing, so a
-- stored count past 5 can only come from concurrent wrong PINs
-- racing the lock -- still locked).
--
-- The table itself only checked attempts >= 0, so an admin/service
-- write or a future RPC replacement could store attempts >= 5
-- with no lock (brute force of the 9000-PIN space continues past
-- the lockout threshold), a lock with attempts < 5 (spurious
-- lockout nobody earned), or attempts = 0 (a row the writer
-- never creates -- success deletes the row).
--
-- Fix: one CHECK at exactly the writer form. Existing rows
-- validate (live probe 2026-12-19: 0 rows).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.boarding_pin_attempts
  DROP CONSTRAINT IF EXISTS chk_boarding_pin_lockout_coherence;
ALTER TABLE public.boarding_pin_attempts
  ADD CONSTRAINT chk_boarding_pin_lockout_coherence CHECK (
    attempts >= 1
    AND (locked_until IS NOT NULL) = (attempts >= 5)
  );

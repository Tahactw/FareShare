-- Creation-rate-log user FK
-- (pr-watch 2026-12-19 14:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog: creation_rate_log.user_id is the only
-- reference column in public without a foreign key (the other
-- hit is user_profiles.user_id, the PK itself). Every writer
-- logs a profile-backed creator -- guard_trip_write logs
-- trips.creator_id, guard_intent_insert logs
-- commute_intents.user_id, guard_room_creation_rate logs
-- departure_rooms.admin_user_id, all FKs to user_profiles --
-- but check_and_log_creation is also directly EXECUTE-granted
-- to authenticated for self-logging, so an account with no
-- profile (or a bypass/service write) could store rate-limit
-- rows for a user who does not exist, and deleting a profile
-- left its ledger rows behind. Live probe 2026-12-19: 1 row,
-- 0 orphans.
--
-- Fix: FK to user_profiles ON DELETE CASCADE, matching the
-- sibling ephemeral user_id FKs (push_subscriptions,
-- notifications, trip_live_positions): the ledger is a
-- rolling-hour counter, so a deleted profile's rows go with it.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.creation_rate_log
  DROP CONSTRAINT IF EXISTS creation_rate_log_user_id_fkey;
ALTER TABLE public.creation_rate_log
  ADD CONSTRAINT creation_rate_log_user_id_fkey
  FOREIGN KEY (user_id)
  REFERENCES public.user_profiles(user_id) ON DELETE CASCADE;

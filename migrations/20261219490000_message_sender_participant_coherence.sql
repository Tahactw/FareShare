-- Message sender/participant coherence composite FK
-- (pr-watch 2026-12-19 17:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a chat message is only
-- meaningful from a participant of that trip -- the lobby
-- client sends as itself and RLS
-- trip_messages_insert_active_participant (20261209203000,
-- re-scoped 20261219010000) requires sender =
-- current_auth_user_id() plus an active participant row
-- (confirmed/arrived_meetup/boarded); every system-message
-- writer (leave_trip admin succession / member left /
-- driver left) stamps a participant of the trip too (the
-- leaver's row stays, cancelled). But the table FKs were
-- single-column (trip_id -> trips.id, sender_id ->
-- user_profiles), so a direct/bypass write or policy
-- replacement could store a message in any trip's 4-slot
-- group chat impersonating any student who never joined
-- it. Live probe: 3 messages, 0 incoherent.
--
-- Fix: composite FK (trip_id, sender_id) ->
-- trip_participants(trip_id, user_id) ON DELETE CASCADE
-- (participant rows are never hard-deleted by writers;
-- cascade only fires with the trip/profile cascades).
-- The active-status gate stays in RLS; this pins identity
-- pairing. Coordinator applies to Supabase; merging alone
-- changes nothing.

ALTER TABLE public.trip_messages
  DROP CONSTRAINT IF EXISTS trip_messages_sender_participant_fkey;
ALTER TABLE public.trip_messages
  ADD CONSTRAINT trip_messages_sender_participant_fkey
  FOREIGN KEY (trip_id, sender_id)
  REFERENCES public.trip_participants(trip_id, user_id)
  ON DELETE CASCADE;

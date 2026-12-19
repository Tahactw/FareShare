-- Intent-owner coherence composite FKs
-- (remy-work 2026-12-19 16:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a participant/waitlist row's
-- commute intent must belong to that same user, but the pairing
-- lived only in writers -- reserve_trip_seat raises 'Commute
-- intent not owned by the caller' when v_intent.user_id <>
-- v_user_id, join_waitlist requires the intent row to match
-- user_id = v_uid, and offer_next_waitlisted passes the waitlist
-- row's own intent through. guard_participant_insert never
-- mentions intent_id, and both table FKs were single-column
-- (intent_id -> commute_intents.id), so a direct/bypass write or
-- writer replacement could attach another student's intent to a
-- booking or waitlist row -- spending/restoring the wrong
-- person's searching intent on leave/switch paths that key off
-- participant.intent_id. Live probe: 0 participant rows and 0
-- waitlist rows carry an intent today, 0 incoherent.
--
-- Fix: UNIQUE (id, user_id) on commute_intents, then composite
-- FKs (intent_id, user_id) on trip_participants and
-- trip_waitlist. NULL intent_id stays legal (host/driver rows,
-- direct joins). Delete actions preserved exactly: participants
-- keep the default NO ACTION, waitlist keeps ON DELETE SET NULL
-- narrowed to the intent_id column only (PG15+ column list) so
-- user_id is never nulled. Coordinator applies to Supabase;
-- merging alone changes nothing.

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS commute_intents_id_user_id_key;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT commute_intents_id_user_id_key
  UNIQUE (id, user_id);

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS trip_participants_intent_id_fkey;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT trip_participants_intent_owner_fkey
  FOREIGN KEY (intent_id, user_id)
  REFERENCES public.commute_intents(id, user_id);

ALTER TABLE public.trip_waitlist
  DROP CONSTRAINT IF EXISTS trip_waitlist_intent_id_fkey;
ALTER TABLE public.trip_waitlist
  ADD CONSTRAINT trip_waitlist_intent_owner_fkey
  FOREIGN KEY (intent_id, user_id)
  REFERENCES public.commute_intents(id, user_id)
  ON DELETE SET NULL (intent_id);

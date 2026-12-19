-- Owner-campus coherence composite FKs
-- (remy-work 2026-12-19 19:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs code + live probe 2026-12-19: a trip or commute
-- intent is a campus-to-home journey for its owner, and every
-- writer takes campus_id from that owner -- commute/new
-- resolves campusId from the profile (localStorage hint seeded
-- at onboarding from the same campus row), matches publishes
-- trips with intent.campus_id for the intent owner, and the
-- retired room-convert writers used the creator profile's
-- campus. But neither guard_trip_write nor guard_intent_insert
-- compares campus_id with the owner's profile, and the table
-- FKs were single-column (campus_id -> campuses,
-- creator_id/user_id -> user_profiles), so a direct-API or
-- bypass write could store a trip/intent on a campus the
-- owner does not belong to -- matching only joins trips and
-- intents of the same campus, so the row would surface to
-- another campus's students while its owner can never be
-- matched back. Live probe: 1 campus, 3 trips, 3 intents,
-- 0 owner-campus mismatches.
--
-- Fix: UNIQUE (user_id, campus_id) on user_profiles as the
-- composite target (user_id is already the PK), then
-- composite FKs (creator_id, campus_id) on trips and
-- (user_id, campus_id) on commute_intents. ON UPDATE CASCADE
-- so an admin campus correction carries the owner's rows
-- with it (a trip whose meetup point still sits on the old
-- campus fails closed on the meetup composite FK instead of
-- silently going incoherent). Delete behaviour matches the
-- existing single-column FKs: trips keep NO ACTION (profile
-- delete already blocked by creator FK), intents CASCADE.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_user_id_campus_id_key;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_user_id_campus_id_key
  UNIQUE (user_id, campus_id);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS trips_creator_campus_fkey;
ALTER TABLE public.trips
  ADD CONSTRAINT trips_creator_campus_fkey
  FOREIGN KEY (creator_id, campus_id)
  REFERENCES public.user_profiles(user_id, campus_id)
  ON UPDATE CASCADE;

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS commute_intents_owner_campus_fkey;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT commute_intents_owner_campus_fkey
  FOREIGN KEY (user_id, campus_id)
  REFERENCES public.user_profiles(user_id, campus_id)
  ON UPDATE CASCADE
  ON DELETE CASCADE;

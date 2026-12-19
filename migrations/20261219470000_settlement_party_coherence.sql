-- Settlement party coherence composite FKs
-- (pr-watch 2026-12-19 17:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a settlement's payer,
-- payee and disputer must all be participants of its trip,
-- but that pairing lived only in writers -- the insert RLS
-- policy (settlements_insert_payer) requires the payer to be
-- an active participant and the payee to be the trip creator
-- (who always has a host participant row from the
-- trips_host_on_insert trigger, and keeps it after leaving,
-- so a previous creator stays a participant), and
-- guard_settlement_insert re-checks the payer participant
-- row while the dispute writers stamp disputed_by as the
-- calling party. The table FKs were single-column
-- (payer_id / payee_id / disputed_by -> user_profiles), so
-- an admin/service bypass write or a guard/policy
-- replacement could record a cash fare owed to, or disputed
-- by, someone who was never in the trip -- earnings and
-- dispute surfaces key off those ids. Live probe: 0
-- settlements, 3 trips, every creator a participant, 0
-- incoherent.
--
-- Fix: composite FKs (trip_id, payer_id),
-- (trip_id, payee_id) and (trip_id, disputed_by) to
-- trip_participants (trip_id, user_id), whose UNIQUE already
-- exists. Delete action preserved exactly: NO ACTION, as
-- the single-column FKs had (trip deletion still cascades
-- settlements and participants in the same statement).
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS settlements_payer_id_fkey;
ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_payer_participant_fkey
  FOREIGN KEY (trip_id, payer_id)
  REFERENCES public.trip_participants(trip_id, user_id);

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS settlements_payee_id_fkey;
ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_payee_participant_fkey
  FOREIGN KEY (trip_id, payee_id)
  REFERENCES public.trip_participants(trip_id, user_id);

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS settlements_disputed_by_fkey;
ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_disputed_by_participant_fkey
  FOREIGN KEY (trip_id, disputed_by)
  REFERENCES public.trip_participants(trip_id, user_id);

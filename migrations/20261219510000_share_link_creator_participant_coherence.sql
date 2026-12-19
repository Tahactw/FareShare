-- Share-link creator/participant coherence composite FK
-- (remy-work 2026-12-19 18:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, pr-watch #1221 live-position
-- coherence in flight; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a family share link is
-- only meaningful from a member of that trip --
-- create_trip_share_link (20261218170000) is the sole writer
-- and requires trip_share_caller_is_member (the creator, who
-- always holds a host participant row, or an active
-- participant), stamps created_by = caller, and the table
-- itself grants no direct access to anyone. But the table
-- FKs were single-column (trip_id -> trips.id, created_by ->
-- user_profiles), so a direct/bypass write or RPC replacement
-- could mint a live share link for any trip in any student's
-- name -- the one sanctioned outside view of a trip's live
-- position (Taha 2026-12-18) attributable to a non-member,
-- and rotation/revocation keyed to a creator who never
-- joined. Live probe: 0 links, 3 trips, every creator a
-- participant, 0 incoherent.
--
-- Fix: composite FK (trip_id, created_by) ->
-- trip_participants(trip_id, user_id) ON DELETE CASCADE
-- (participant rows are never hard-deleted by writers;
-- cascade only fires with the trip/profile cascades, matching
-- the table's existing cascades). The member/status gate
-- stays in the RPC; this pins identity pairing. Coordinator
-- applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trip_share_links
  DROP CONSTRAINT IF EXISTS trip_share_links_creator_participant_fkey;
ALTER TABLE public.trip_share_links
  ADD CONSTRAINT trip_share_links_creator_participant_fkey
  FOREIGN KEY (trip_id, created_by)
  REFERENCES public.trip_participants(trip_id, user_id)
  ON DELETE CASCADE;

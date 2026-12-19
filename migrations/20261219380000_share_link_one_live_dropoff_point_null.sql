-- One-live share link + legacy dropoff-point coherence
-- (remy-work 2026-12-19 13:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs code + live probe:
-- 1. trip_share_links: Taha's family-share rule (2026-12-18)
--    is ONE temporary revocable link per member per trip --
--    create_trip_share_link revokes the caller's previous
--    live link before inserting (rotation), serialized by a
--    pg_advisory_xact_lock (20261218340000), and
--    revoke_trip_share_link kills the live row. But the table
--    itself has no uniqueness on the live row: the only
--    unique index is token_hash. A bypass write
--    (postgres/service_role, guard/RPC replacement) could
--    store a second simultaneously-live link for the same
--    member+trip, so revoking/rotating "the" link would
--    leave the other one exposing the driver's live position
--    to its holder. Live probe 2026-12-19: 0 share links.
-- 2. trip_participants.dropoff_point: legacy geography column
--    with no writer and no reader anywhere in src (dropoff is
--    the corridor label only, pinned 20261219290000), yet the
--    participant guard leaves it own-row editable, so a direct
--    PostgREST PATCH could store an arbitrary point on the
--    roster row. Live probe: 4 participants, all NULL.
--
-- Fix: partial unique index at exactly the writer form +
-- CHECK pinning the legacy column to its only writer form.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_one_live_per_member
  ON public.trip_share_links (trip_id, created_by)
  WHERE revoked_at IS NULL;

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_dropoff_point_null;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_dropoff_point_null
  CHECK (dropoff_point IS NULL);

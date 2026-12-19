-- Lifecycle stamp order CHECKs (pr-watch 2026-12-19 03:55, fleet
-- PR #1132 held unchanged on the money-copy fix from 03:25, no other
-- open PRs; Gemini skipped per Taha STOP SIGN-IN 2026-12-18 22:02,
-- NO copy/design change; Issues untouched).
--
-- Continuation of 20261219080000 (timestamp order checks): that
-- migration covered the subscription period, share-link expiry and
-- safety/settlement/participant/waitlist-offer event stamps, but the
-- remaining server-maintained lifecycle stamps still had no
-- table-level floor at row creation:
--
-- 1. driver_subscriptions submitted_at/reviewed_at/
--    cancel_requested_at/refund_sent_at/cancelled_at/
--    refund_received_at/refund_disputed_at/updated_at: the client
--    sends some of these, but guard_driver_subscription_write
--    normalizes every one of them on every path (live-verified
--    function body: now(), pin to OLD, or NULL — never the client
--    value), so a pre-creation stamp is always corruption. It also
--    breaks the admin queues that order by refund_disputed_at /
--    submitted_at and the refund ageing that trusts them.
--    Live: 1 subscription, 0 violations.
--
-- 2. trip_share_links.revoked_at: only ever stamped now() by
--    create_trip_share_link rotation / revoke_trip_share_link /
--    trip-end revoke. A pre-creation revocation would make a live
--    family link look revoked-before-issued in audit. Live: 0 links.
--
-- 3. updated_at on push_subscriptions, settlements, user_profiles
--    (aaa_server_ts_insert/update triggers stamp created_at and
--    updated_at = now() and pin created_at on update) and
--    trip_waitlist (defaults on insert, waitlist RPCs stamp
--    updated_at = now(), client never sends it). updated_at <
--    created_at is impossible on every legitimate path and breaks
--    freshness ordering that trusts updated_at.
--    trips.updated_at deliberately excluded: the summary client
--    sends it and guard_trip_write does not overwrite it on
--    UPDATE, so device clock skew could legitimately land it
--    before created_at (same reasoning as verification reviewed_at
--    in 20261219080000).
--    Live: 0 violations on all four tables.
--
-- Fix: CHECKs at exactly those server-maintained forms. Existing
-- rows validate; every legitimate write path already stores them.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_subscriptions_stamps_after_created;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_subscriptions_stamps_after_created
  CHECK (
    submitted_at >= created_at
    AND reviewed_at >= created_at
    AND cancel_requested_at >= created_at
    AND refund_sent_at >= created_at
    AND cancelled_at >= created_at
    AND refund_received_at >= created_at
    AND refund_disputed_at >= created_at
    AND updated_at >= created_at
  );

ALTER TABLE public.trip_share_links
  DROP CONSTRAINT IF EXISTS chk_share_links_revoked_after_created;
ALTER TABLE public.trip_share_links
  ADD CONSTRAINT chk_share_links_revoked_after_created
  CHECK (revoked_at >= created_at);

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_updated_after_created;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_updated_after_created
  CHECK (updated_at >= created_at);

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_updated_after_created;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_updated_after_created
  CHECK (updated_at >= created_at);

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_user_profiles_updated_after_created;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_user_profiles_updated_after_created
  CHECK (updated_at >= created_at);

ALTER TABLE public.trip_waitlist
  DROP CONSTRAINT IF EXISTS chk_waitlist_updated_after_created;
ALTER TABLE public.trip_waitlist
  ADD CONSTRAINT chk_waitlist_updated_after_created
  CHECK (updated_at >= created_at);

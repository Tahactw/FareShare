-- Missing reference FKs (remy-work 2026-12-19 05:29, fleet PR
-- #1132 held unchanged b5d3a29 on the money-copy fix, no other
-- open PRs; Gemini skipped per Taha STOP SIGN-IN 2026-12-18
-- 22:02, NO copy/design change; Issues untouched).
--
-- Live catalog probe: every uuid/text reference column in public
-- carries a foreign key EXCEPT two --
--   notifications.trip_id          (uuid, nullable)
--   driver_subscriptions.reviewed_by (text, nullable)
-- reviewed_by is an FK in both sibling review tables
-- (safety_reports, verification_submissions), and every other
-- trip_id column is an FK to trips. Without these, the
-- admin/service write path (or a future guard replacement --
-- guard_subscription_write stamps reviewed_by from
-- current_auth_user_id(), notify_push writes trip_id from real
-- trips) could store a reviewer who does not exist, and a
-- creator deleting a matching trip leaves notifications
-- pointing at a trip that is gone (dead deep link in the inbox)
-- instead of clearing the reference.
--
-- Fix: FK notifications.trip_id -> trips(id) ON DELETE SET NULL
-- (the notification itself is history and stays; only the dead
-- trip reference clears) and FK driver_subscriptions.reviewed_by
-- -> user_profiles(user_id) ON DELETE SET NULL (the review
-- record stays; a deleted reviewer profile cannot leave a
-- dangling stamp -- sibling tables use NO ACTION, but their
-- rows are evidence records, while a subscription must remain
-- deletable-profile-safe for the driver's own history; SET NULL
-- is the weaker, non-blocking form and reviewed_at/status
-- coherence is already CHECK-guarded). Partial indexes on both
-- columns so trip/profile deletes do not seq-scan (the
-- remaining-FK-indexes pattern of 20261218500000;
-- idx_notifications_user_type_trip_created leads with user_id
-- and cannot serve a trip_id lookup).
--
-- Existing rows validate (live probe 2026-12-19: 1 notification
-- with trip_id, 0 orphans; 1 reviewed subscription, 0 orphan
-- reviewers). No client embed can break: nothing embeds
-- user_profiles from driver_subscriptions or trips from
-- notifications (separate queries / plain column selects,
-- grep-verified), so the second FK to user_profiles creates no
-- PostgREST PGRST201 ambiguity on any live query.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_trip_id_fkey;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_trip_id_fkey
  FOREIGN KEY (trip_id) REFERENCES public.trips(id)
  ON DELETE SET NULL;

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS driver_subscriptions_reviewed_by_fkey;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT driver_subscriptions_reviewed_by_fkey
  FOREIGN KEY (reviewed_by) REFERENCES public.user_profiles(user_id)
  ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_trip_id
  ON public.notifications (trip_id)
  WHERE trip_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_driver_subscriptions_reviewed_by
  ON public.driver_subscriptions (reviewed_by)
  WHERE reviewed_by IS NOT NULL;

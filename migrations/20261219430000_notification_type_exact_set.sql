-- Notification type exact-set check
-- (remy-work 2026-12-19 15:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: notifications.type is the
-- only enum-like text column in public without a value-set
-- CHECK (every status/kind/event/category/severity/role/state
-- sibling has one); the table only caps its length at 64.
-- Inbox rows are written solely by notify_push (authenticated
-- INSERT revoked), whose live callers pass exactly 18 types --
-- full, join, left, admin_transfer, chat, activated, rejected,
-- new_student, driver, subscription, subscription_renewal,
-- trip_cancelled, trip_removed, waitlist_offer, sos,
-- settlement_disputed, settlement_resolved,
-- settlement_dispute_withdrawn -- plus notify_push's own
-- 'general' default. Live rows: activated/join/subscription
-- only, 0 outside the set. A bypass/service write or a future
-- caller typo could otherwise store a type no client icon,
-- push TTL/tag mapping, or inbox filter recognises, silently
-- (notify_push swallows inbox-insert errors by design).
--
-- Fix: CHECK pinning type to exactly the writer set, matching
-- the sibling enum checks. A new notification kind must extend
-- this constraint in its own migration -- that is the point.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_type_exact;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_type_exact
  CHECK (type = ANY (ARRAY[
    'general',
    'full', 'join', 'left', 'admin_transfer', 'chat',
    'activated', 'rejected', 'new_student', 'driver',
    'subscription', 'subscription_renewal',
    'trip_cancelled', 'trip_removed', 'waitlist_offer', 'sos',
    'settlement_disputed', 'settlement_resolved',
    'settlement_dispute_withdrawn'
  ]));

-- Renewal-reminder owner coherence composite FK
-- (pr-watch 2026-12-19 16:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a renewal reminder's
-- user_id must be the owner of its subscription, but the
-- pairing lived only in the sole writer --
-- send_subscription_renewal_reminders selects s.id and
-- s.user_id from the same driver_subscriptions row and
-- inserts both. The table FKs were single-column
-- (subscription_id -> driver_subscriptions.id, user_id ->
-- user_profiles.user_id), so a direct/bypass write or writer
-- replacement could attach one driver's subscription to
-- another user's reminder row. Because dedupe is
-- UNIQUE (subscription_id, event), that incoherent row would
-- also claim the threshold slot and silently suppress the
-- real driver's renewal reminder for that cycle, while the
-- notification/push keys off the reminder's user. Live
-- probe: 0 reminder rows, 1 subscription, 0 incoherent.
--
-- Fix: UNIQUE (id, user_id) on driver_subscriptions, then a
-- composite FK (subscription_id, user_id) on
-- subscription_renewal_reminders. Delete action preserved
-- exactly: ON DELETE CASCADE, as the single-column FK had.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS driver_subscriptions_id_user_id_key;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT driver_subscriptions_id_user_id_key
  UNIQUE (id, user_id);

ALTER TABLE public.subscription_renewal_reminders
  DROP CONSTRAINT IF EXISTS subscription_renewal_reminders_subscription_id_fkey;
ALTER TABLE public.subscription_renewal_reminders
  ADD CONSTRAINT subscription_renewal_reminders_owner_fkey
  FOREIGN KEY (subscription_id, user_id)
  REFERENCES public.driver_subscriptions(id, user_id)
  ON DELETE CASCADE;

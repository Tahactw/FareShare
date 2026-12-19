-- Renewal-reminder coverage-month coherence composite FK
-- (remy-work 2026-12-19 23:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- via API CLI flash-lite after Hydrogen 503 raised a
-- nullable-parent objection, audited vs Postgres FK
-- semantics below; NO copy/design change; Issues untouched).
--
-- A renewal reminder belongs to one paid cycle: its
-- coverage_month is the subscription's coverage month. The
-- sole writer send_subscription_renewal_reminders selects
-- active rows only and copies coverage_month from the same
-- driver_subscriptions row (its COALESCE fallback to the
-- expires_at month never fires for active rows: status
-- coherence requires starts_at/expires_at on active rows and
-- period/coverage coherence then requires coverage_month NOT
-- NULL with expires_at at that month's end). The owner
-- pairing was table-pinned in 20261219460000, but the
-- coverage-month pairing lived only in the writer, so a
-- postgres/service bypass write or writer replacement could
-- attach a reminder stamped with a wrong month to a
-- subscription. Because dedupe is UNIQUE (subscription_id,
-- event), that incoherent row would claim the threshold slot
-- and silently suppress the real driver's renewal reminder
-- for that cycle -- the same harm the owner FK closed.
-- Live probe 2026-12-19: 0 reminder rows, 1 subscription
-- with coverage_month set, 0 incoherent.
--
-- Fix: UNIQUE (id, coverage_month) on driver_subscriptions,
-- then a composite FK (subscription_id, coverage_month) on
-- subscription_renewal_reminders. coverage_month stays
-- nullable on the subscription (period-less awaiting/proof
-- rows): a reminder's NOT NULL month can only reference a
-- subscription row carrying that exact month, which is
-- precisely the writer form. ON DELETE CASCADE preserves
-- the existing delete behaviour; ON UPDATE CASCADE lets a
-- coverage-month correction carry its reminders with it
-- instead of failing closed.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS driver_subscriptions_id_coverage_month_key;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT driver_subscriptions_id_coverage_month_key
  UNIQUE (id, coverage_month);

ALTER TABLE public.subscription_renewal_reminders
  DROP CONSTRAINT IF EXISTS subscription_renewal_reminders_coverage_fkey;
ALTER TABLE public.subscription_renewal_reminders
  ADD CONSTRAINT subscription_renewal_reminders_coverage_fkey
  FOREIGN KEY (subscription_id, coverage_month)
  REFERENCES public.driver_subscriptions(id, coverage_month)
  ON UPDATE CASCADE
  ON DELETE CASCADE;

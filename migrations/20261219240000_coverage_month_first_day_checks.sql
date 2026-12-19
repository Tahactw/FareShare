-- Coverage-month first-day CHECKs (pr-watch 2026-12-19 08:55,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- coverage_month is the paid cycle's identity: the
-- one-open-row-per-(driver, coverage_month) UNIQUE index, the
-- early-renewal window, and the renewal-reminder dedupe all key
-- on it being the FIRST day of the Cairo month the row pays for.
-- That shape lived only in the writers --
-- guard_driver_subscription_write stamps date_trunc('month', ...)
-- on insert (current month, or the month after the covering
-- row's expiry for a renewal), pins OLD on update, and
-- backfills coalesce(OLD, current month) at activation;
-- send_subscription_renewal_reminders copies that value or
-- date_trunc('month', expires_at) for legacy rows. But the guard
-- returns NEW untouched for postgres/service_role, and neither
-- table had a CHECK on the column, so an admin/service write or
-- a future guard replacement could store a mid-month
-- coverage_month: the same paid month under two different days
-- defeats the one-per-month UNIQUE (a second open 200 EGP row
-- for a month already paid) and splits the reminder dedupe.
--
-- Fix: one CHECK per table at exactly the writer form.
-- driver_subscriptions keeps NULL legal (legacy rows predate the
-- column; every reader coalesces), reminders are NOT NULL and
-- always first-of-month. Existing rows validate (live probe
-- 2026-12-19: 1 subscription, 0 NULL, 0 non-first; 0 reminders).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_coverage_month_first;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_coverage_month_first CHECK (
    coverage_month IS NULL
    OR extract(day FROM coverage_month) = 1
  );

ALTER TABLE public.subscription_renewal_reminders
  DROP CONSTRAINT IF EXISTS chk_renewal_reminders_coverage_month_first;
ALTER TABLE public.subscription_renewal_reminders
  ADD CONSTRAINT chk_renewal_reminders_coverage_month_first CHECK (
    extract(day FROM coverage_month) = 1
  );

-- Subscription period/coverage-month coherence CHECK
-- (remy-work 2026-12-19 22:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- consulted via API CLI flash-lite after Hydrogen 503 -- its
-- coverage-alignment suggestion audited against code, the rest
-- already pinned; NO copy/design change; Issues untouched).
--
-- A paid subscription period is exactly its coverage month
-- (Africa/Cairo): the sole activation writer in
-- guard_driver_subscription_write sets
--   starts_at  = greatest(now(), coverage month start Cairo)
--   expires_at = next month start Cairo - 1 second
-- and every other path either keeps that period untouched
-- (expiry flip, cancel/refund) or NULLs both stamps
-- (insert, rejection). The table only pinned the pair
-- (starts/expires both NULL or both set, expires > starts,
-- coverage_month is a first-of-month), so a postgres/service
-- bypass write (the guard returns NEW untouched there) or a
-- future guard edit could stretch expires_at years past the
-- paid month -- the publish gate reads expires_at, so that is
-- a free driver subscription -- or move coverage_month away
-- from the period, breaking the one-open-row-per-month unique
-- index, renewal reminders and the pro-rata refund math.
--
-- Deliberate exclusions: period-less rows (awaiting_payment,
-- proof_submitted, rejected) may carry any first-of-month
-- coverage_month, including a future renewal month; only a
-- stored period must match its coverage month exactly.
-- Live probe: 0 incoherent rows.
--
-- Fix: pin the period to the coverage month at the table.
-- Existing rows validate; every legitimate writer already
-- stores these shapes. Coordinator applies to Supabase;
-- merging alone changes nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_period_coverage_coherence;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_period_coverage_coherence
  CHECK (
    starts_at IS NULL
    OR (
      coverage_month IS NOT NULL
      AND starts_at >= (coverage_month::timestamp AT TIME ZONE 'Africa/Cairo')
      AND starts_at < (((coverage_month + interval '1 month')::timestamp)
        AT TIME ZONE 'Africa/Cairo')
      AND expires_at = (((coverage_month + interval '1 month')::timestamp)
        AT TIME ZONE 'Africa/Cairo') - interval '1 second'
    )
  );

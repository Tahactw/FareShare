-- Settlement no-commission CHECKs (remy-work 2026-12-19 04:29,
-- fleet PR #1132 held unchanged on the money-copy fix, no other
-- open PRs; Gemini skipped per Taha STOP SIGN-IN 2026-12-18 22:02,
-- NO copy/design change; Issues untouched).
--
-- Taha's standing decision (2026-12-15): NO commission anywhere --
-- the 200 EGP/month driver subscription is the only revenue, the
-- driver keeps 100% and collects cash. Settlements therefore
-- always record platform_fee_egp = 0 and net_payee_amount_egp =
-- gross_amount_egp. That invariant currently lives ONLY in the
-- guard triggers (guard_settlement_insert / guard_settlement_update
-- force fee := 0, net := gross; live-verified, no 0.10 anywhere).
-- The table itself only checks amounts are non-negative and gross
-- <= 20000, so a future guard replacement that reintroduces a
-- percentage (the pre-2026-12-15 guards computed round(gross *
-- 0.10, 2)) would silently start taking commission again with
-- nothing at the table level to stop it, and get_my_earnings_totals
-- would faithfully sum the fee.
--
-- Fix: CHECKs at exactly the no-commission form, mirroring
-- the amount-200 CHECK on the subscription side. Existing
-- rows validate (live: 0 settlements); every legitimate write
-- path already stores fee 0 / net = gross (guards force it, the
-- summary client sends it).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_no_commission;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_no_commission
  CHECK (
    platform_fee_egp = 0
    AND net_payee_amount_egp = gross_amount_egp
  );

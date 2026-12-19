-- Identity-pair + settlement money-sum CHECKs (pr-watch 2026-12-19
-- 04:25, fleet PR #1132 held unchanged b5d3a29 on the money-copy fix
-- from 03:25, no other open PRs; Gemini skipped per Taha STOP
-- SIGN-IN 2026-12-18 22:02, NO copy/design change; Issues
-- untouched).
--
-- Fresh audit hunt: user_blocks already carries its identity-pair
-- rule as a table CHECK (user_blocks_no_self_block, 20261211120000),
-- but the other two identity pairs lived only in guard/RLS bodies,
-- and the settlement money split had range CHECKs with no sum
-- coherence (live catalog probe 2026-12-19):
--
-- 1. settlements.payer_id <> payee_id: enforced only inside
--    guard_settlement_insert (live-verified body). A guard edit or a
--    definer path could store a self-settlement, which the summary
--    and dispute flows would render as paying yourself.
--
-- 2. settlements net_payee_amount_egp + platform_fee_egp =
--    gross_amount_egp: the guard always writes exactly this split
--    (today fee = 0 and net = gross, NO commission per Taha
--    2026-12-15; pre-2026-12-15 rows wrote fee = round(gross*0.10,2)
--    and net = gross - fee), but the table only checked each amount
--    >= 0 and gross <= 20000. Net or fee could exceed gross, so
--    earnings totals summing net would overstate what riders paid.
--
-- 3. trip_ratings.rater_id <> ratee_id: enforced only in the
--    trip_ratings_insert_participant RLS policy. A policy edit could
--    reopen self-rating, inflating rating_avg/rating_count.
--
-- Live: 0 settlements, 0 ratings, 0 violations. Fix: CHECKs at
-- exactly those guard/RLS forms. Existing rows validate; every
-- legitimate write path already stores them.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_payer_not_payee;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_payer_not_payee
  CHECK (payer_id <> payee_id);

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_money_sum;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_money_sum
  CHECK (net_payee_amount_egp + platform_fee_egp = gross_amount_egp);

ALTER TABLE public.trip_ratings
  DROP CONSTRAINT IF EXISTS chk_trip_ratings_rater_not_ratee;
ALTER TABLE public.trip_ratings
  ADD CONSTRAINT chk_trip_ratings_rater_not_ratee
  CHECK (rater_id <> ratee_id);

-- Subscription-history + FK lookup indexes (remy-work 2026-12-18
-- 22:29, fresh audit hunt, no open PRs; Gemini skipped per Taha
-- STOP SIGN-IN 22:02, NO copy/design change; Issues untouched).
--
-- driver_subscriptions has no plain user_id index (live-verified
-- 2026-12-18): the only user_id indexes are partial uniques for
-- pending rows and for (user_id, coverage_month) in live statuses,
-- neither of which serves the own-history query the client runs on
-- home, profile and driver/vehicles (eq user_id, order created_at
-- desc, limit 4, all statuses incl. rejected/expired/cancelled),
-- nor the per-user lookups in has_active_driver_subscription and
-- the renewal-reminder NOT EXISTS checks. At launch scale those
-- seq-scan a table that grows one row per driver per month.
--
-- Same FK-lookup gap, smaller: settlements.payer_id (payee_id has
-- idx_settlements_payee_created, payer_id has none; profile delete
-- cascades through it), safety_reports.trip_id /
-- reported_user_id (trip delete cascade + admin lookups by trip /
-- reported user), trip_live_positions.user_id (profile delete
-- cascade), trip_waitlist.intent_id (intent delete cascade).
--
-- Plain CREATE INDEX IF NOT EXISTS (tables are pre-launch tiny:
-- 1 subscription, 3 trips, 4 profiles live). No data change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE INDEX IF NOT EXISTS idx_driver_subscriptions_user_created
  ON public.driver_subscriptions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_settlements_payer_created
  ON public.settlements (payer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_safety_reports_trip_created
  ON public.safety_reports (trip_id, created_at DESC)
  WHERE trip_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_reports_reported_created
  ON public.safety_reports (reported_user_id, created_at DESC)
  WHERE reported_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trip_live_positions_user
  ON public.trip_live_positions (user_id);

CREATE INDEX IF NOT EXISTS idx_trip_waitlist_intent
  ON public.trip_waitlist (intent_id)
  WHERE intent_id IS NOT NULL;

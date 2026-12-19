-- Timestamp order/pairing CHECKs (pr-watch 2026-12-19 03:25, fresh
-- audit hunt, no open PRs, no recent dash/agent4 branches; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design
-- change; Issues untouched).
--
-- Live catalog probe: window ordering on trips/commute_intents
-- already carries CHECKs (chk_*_window_duration), but the other
-- server-maintained timestamp pairs were invariants held only by
-- guard/RPC bodies:
--
-- 1. driver_subscriptions.starts_at/expires_at: insert guard nulls
--    both, approval sets both (calendar-month coverage), rejection
--    nulls both, every other path pins both to OLD. Nothing at the
--    table level stops an unpaired period (starts set, expires
--    NULL reads as never-expiring coverage to has_active checks
--    that test expires_at > now() OR NULL handling) or an inverted
--    period. Live: 1 subscription, paired, ordered.
--
-- 2. trip_share_links.expires_at: Taha's rule is a temporary
--    family link of at most 12 hours, dies at trip end;
--    create_trip_share_link stores now()+12h. The column itself
--    accepted any expiry, so a guard/RPC edit could mint a
--    permanent live-tracking link. Live: 0 share links.
--
-- 3. Event stamps safety_reports.reviewed_at,
--    settlements.disputed_at/payee_confirmed_at/
--    payer_marked_paid_at, trip_participants.arrived_at/
--    boarded_at/cancelled_at and trip_waitlist.offer_expires_at
--    are all server-stamped (guard/server_ts triggers, offer RPC)
--    at or after row creation; a pre-creation stamp is always
--    corruption and breaks FIFO/age ordering that trusts them.
--    verification_submissions.reviewed_at deliberately excluded:
--    the admin client sends it, so client clock skew could
--    legitimately land it a breath before created_at.
--    Live: 0 violations on every table above.
--
-- Fix: CHECKs at exactly those server-maintained forms. Existing
-- rows validate; every legitimate write path already stores them.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_subscriptions_period_paired;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_subscriptions_period_paired
  CHECK ((starts_at IS NULL) = (expires_at IS NULL));

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_subscriptions_period_order;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_subscriptions_period_order
  CHECK (expires_at > starts_at);

ALTER TABLE public.trip_share_links
  DROP CONSTRAINT IF EXISTS chk_share_links_expiry_window;
ALTER TABLE public.trip_share_links
  ADD CONSTRAINT chk_share_links_expiry_window
  CHECK (
    expires_at > created_at
    AND expires_at <= created_at + interval '12 hours'
  );

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reviewed_after_created;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reviewed_after_created
  CHECK (reviewed_at >= created_at);

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_events_after_created;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_events_after_created
  CHECK (
    disputed_at >= created_at
    AND payee_confirmed_at >= created_at
    AND payer_marked_paid_at >= created_at
  );

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_events_after_created;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_events_after_created
  CHECK (
    arrived_at >= created_at
    AND boarded_at >= created_at
    AND cancelled_at >= created_at
  );

ALTER TABLE public.trip_waitlist
  DROP CONSTRAINT IF EXISTS chk_waitlist_offer_after_created;
ALTER TABLE public.trip_waitlist
  ADD CONSTRAINT chk_waitlist_offer_after_created
  CHECK (offer_expires_at > created_at);

-- Revoke direct EXECUTE on trigger functions + PUBLIC helper RPCs
-- (pr-watch 2026-12-19 00:25, fresh audit hunt, no open PRs;
-- Gemini skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Live catalog probe (2026-12-19): 28 of 53 public trigger
-- functions still carry the init-era grants (PUBLIC + anon +
-- authenticated EXECUTE): every guard_*, push_on_*, server_ts_*
-- and friends listed below. The other 25 trigger functions were
-- already locked to postgres/service_role by later migrations
-- and fire normally in production -- trigger execution does not
-- check the invoking user's EXECUTE privilege (probe-verified
-- 2026-12-19: authenticated INSERT fired the already-revoked
-- lock_participant_user() trigger in a rolled-back transaction).
-- Direct EXECUTE on a trigger function is therefore pure blast
-- radius: PostgREST exposes public functions as RPC endpoints,
-- and a future signature/body change could turn a guard into a
-- callable oracle or write path for anon/authenticated callers.
--
-- Same class, helper RPCs: current_auth_user_id(),
-- current_user_is_admin() and current_user_is_verified() carry
-- PUBLIC EXECUTE on top of their anon/authenticated grants.
-- Only the PUBLIC grant goes: anon and authenticated must keep
-- EXECUTE because 47 RLS policies are scoped to the {public}
-- role and are therefore evaluated for anon callers too --
-- revoking anon EXECUTE makes every anon public read (campuses,
-- trips) abort with "permission denied for function
-- current_auth_user_id" instead of returning the anon-policy
-- rows (probe-proven 2026-12-19, grant restored same run). The
-- helpers are caller-pinned (null/false for anon), so the anon
-- grant itself is not an oracle.
--
-- Fix: revoke EXECUTE on the 28 trigger functions from PUBLIC,
-- anon and authenticated; revoke EXECUTE on the 3 helpers from
-- PUBLIC only. service_role/postgres unchanged, no data
-- change, no policy or body change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

REVOKE EXECUTE ON FUNCTION
  public.guard_driver_subscription_write(),
  public.guard_intent_insert(),
  public.guard_notification_update(),
  public.guard_participant_insert(),
  public.guard_participant_update(),
  public.guard_push_subscription_write(),
  public.guard_room_creation_rate(),
  public.guard_room_message_insert(),
  public.guard_safety_report_insert(),
  public.guard_safety_report_update(),
  public.guard_settlement_insert(),
  public.guard_trip_delete(),
  public.guard_trip_message_insert(),
  public.guard_trip_write(),
  public.guard_user_block_insert(),
  public.guard_verification_insert(),
  public.notify_settlement_dispute(),
  public.push_on_driver_status(),
  public.push_on_driver_subscription(),
  public.server_ts_insert(),
  public.server_ts_insert_updated(),
  public.server_ts_participant_update(),
  public.server_ts_settlement_insert(),
  public.server_ts_settlement_update(),
  public.server_ts_update_pin(),
  public.server_ts_update_pin_updated(),
  public.touch_trip_live_position(),
  public.trip_host_on_insert()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION
  public.current_auth_user_id(),
  public.current_user_is_admin(),
  public.current_user_is_verified()
  FROM PUBLIC;

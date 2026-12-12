-- 2026-12-12 ~05:35 EET — Remy (remy-work): user_blocks had no cap.
-- Any authenticated profile could block every other profile and churn
-- block/unblock unlimited times: each row is returned by
-- list_blocked_user_ids on every home load, list_my_blocks on profile,
-- and consulted by matcher/reserve/rooms checks, so one scripted account
-- inflates every surface that reads its block list. Live: 0 blocks,
-- 4 profiles — preventive. (Verification-flood candidate audited first:
-- one-pending-per-type unique index already bounds that queue.)
-- Fix: BEFORE INSERT guard — max 200 blocks per blocker total and max
-- 30 new blocks per blocker per hour (created_at is server-forced by
-- aaa_server_ts_insert, which sorts before this trigger). Unblocking
-- stays unlimited. postgres/service_role/admin bypass.

CREATE OR REPLACE FUNCTION public.guard_user_block_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF (SELECT count(*) FROM public.user_blocks
      WHERE blocker_id = NEW.blocker_id) >= 200 THEN
    RAISE EXCEPTION 'block_limit_reached' USING ERRCODE = '23514';
  END IF;
  IF (SELECT count(*) FROM public.user_blocks
      WHERE blocker_id = NEW.blocker_id
        AND created_at > now() - interval '1 hour') >= 30 THEN
    RAISE EXCEPTION 'block_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_user_blocks_insert ON public.user_blocks;
CREATE TRIGGER guard_user_blocks_insert
BEFORE INSERT ON public.user_blocks
FOR EACH ROW EXECUTE FUNCTION public.guard_user_block_insert();

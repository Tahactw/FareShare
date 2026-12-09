-- Authenticated-QA fix #4 (negative RLS tests, 2026-12-09): RLS is row-level,
-- not column-level, and three abuse cases were confirmed live against
-- production with a normal student account:
--   1. A student could UPDATE their own user_profiles row and add 'admin'
--      to role_flags (full privilege escalation) or rewrite rating_avg.
--   2. A settlement payer could forge payee_confirmed_at (fake dual-confirm).
-- Guard triggers: non-admin callers editing their own profile get the
-- protected columns silently reverted; settlement parties can only touch
-- their own side of the confirmation. Admins (and SQL migrations, where
-- current_auth_user_id() is NULL) are unaffected.

CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = public.current_auth_user_id() THEN
    NEW.student_status := OLD.student_status;
    NEW.driver_status := OLD.driver_status;
    NEW.role_flags := OLD.role_flags;
    NEW.rating_avg := OLD.rating_avg;
    NEW.rating_count := OLD.rating_count;
    NEW.no_show_count := OLD.no_show_count;
    NEW.restricted_until := OLD.restricted_until;
    NEW.phone_verified := OLD.phone_verified;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER user_profiles_guard_update
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_update();

CREATE OR REPLACE FUNCTION public.guard_settlement_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF v_caller = OLD.payer_id THEN
    NEW.payee_confirmed_at := OLD.payee_confirmed_at;
  ELSIF v_caller = OLD.payee_id THEN
    NEW.payer_marked_paid_at := OLD.payer_marked_paid_at;
    NEW.payment_method := OLD.payment_method;
    NEW.gross_amount_egp := OLD.gross_amount_egp;
    NEW.net_payee_amount_egp := OLD.net_payee_amount_egp;
  END IF;
  IF NEW.status = 'settled' AND NEW.payee_confirmed_at IS NULL THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER settlements_guard_update
  BEFORE UPDATE ON public.settlements
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_settlement_update();

GRANT EXECUTE ON FUNCTION public.guard_profile_update() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.guard_settlement_update() TO authenticated, service_role;

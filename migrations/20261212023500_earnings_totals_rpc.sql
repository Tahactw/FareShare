-- 2026-12-12 unbounded history loads (remy-work): /driver/earnings loaded
-- EVERY settlement row (select *) to compute its totals client-side, so the
-- page payload grows forever with a driver's history. This caller-scoped
-- aggregate returns the same four sums over ALL of the caller's rows
-- (settled net/fees, pending+payer_sent net/fees — exactly the client's
-- previous reduce), letting the client cap its list at the latest 100 rows
-- unioned with every still-actionable pending/payer_sent row without the
-- totals ever understating. No user_id parameter: the payee is always
-- current_auth_user_id(), so one driver can never read another's totals.
CREATE OR REPLACE FUNCTION public.get_my_earnings_totals()
RETURNS TABLE (
  settled_net NUMERIC,
  settled_fees NUMERIC,
  waiting_net NUMERIC,
  waiting_fees NUMERIC
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    COALESCE(SUM(COALESCE(s.net_payee_amount_egp, 0))
      FILTER (WHERE s.status = 'settled'), 0),
    COALESCE(SUM(COALESCE(s.platform_fee_egp, 0))
      FILTER (WHERE s.status = 'settled'), 0),
    COALESCE(SUM(COALESCE(s.net_payee_amount_egp, 0))
      FILTER (WHERE s.status IN ('pending', 'payer_sent')), 0),
    COALESCE(SUM(COALESCE(s.platform_fee_egp, 0))
      FILTER (WHERE s.status IN ('pending', 'payer_sent')), 0)
  FROM public.settlements s
  WHERE s.payee_id = public.current_auth_user_id()
    AND public.current_auth_user_id() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_my_earnings_totals() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_earnings_totals() TO authenticated;

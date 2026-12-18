-- Retire three dead driver RPCs (2026-12-18, Remy pr-watch audit
-- hunt; Gemini web2api upstream 401 known/reported, no copy/design
-- change).
--
-- post_driver_offer(UUID, INT, NUMERIC) is the departure-room
-- driver-offer RPC. The room surface was retired in
-- 20261218260000 (Taha closed #10: sonar + lobby are the gathering
-- route), but that migration revoked only the six room RPCs and
-- missed this one. Verified on main + live 2026-12-18: zero src/
-- references, yet EXECUTE is still granted to authenticated
-- (live probe auth_exec=true). A verified, subscribed driver could
-- still call it directly through PostgREST and write driver_offer
-- rows into the retired room tables outside the sonar/lobby rules.
-- Driver trips are created by direct trips inserts gated by
-- guard_trip_write (subscription, verified vehicle, price).
--
-- get_my_earnings_totals() and list_my_payer_names() served the
-- removed /driver/earnings page (replaced by /driver/subscription;
-- no commission anywhere, driver keeps 100% cash). Zero src/
-- references on main, both still granted to authenticated live.
-- Payment history reads settlements directly. Keeping dead
-- SECURITY DEFINER aggregates over settlements (incl. platform-fee
-- sums from the abolished commission model) is needless surface.
--
-- Fix: revoke EXECUTE on all three from PUBLIC, anon and
-- authenticated. service_role keeps its grant for admin tooling;
-- function bodies stay so historical migrations and the
-- fresh-project bundle remain ordered, and re-enabling is a grant
-- away. Coordinator applies to Supabase; merging alone changes
-- nothing live.

REVOKE ALL ON FUNCTION public.post_driver_offer(UUID, INT, NUMERIC)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_my_earnings_totals()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_my_payer_names()
  FROM PUBLIC, anon, authenticated;

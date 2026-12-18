-- Retire two dead legacy RPCs (2026-12-18, Remy pr-watch audit
-- hunt; Gemini web2api upstream 401 known/reported, no copy/design
-- change; Issues untouched).
--
-- get_trip_by_share_token(TEXT) is the legacy permanent-token
-- lookup. The revocable family-share links (20261218170000,
-- get_shared_trip) replaced it as the sharing path, and that
-- migration already revoked anon. Verified on main + live
-- 2026-12-18: zero src/ references and no internal SQL callers,
-- yet EXECUTE is still granted to authenticated (live probe
-- auth_exec=true). The token itself is server-generated
-- (20261217093000) and share_token has no client SELECT grant,
-- so the RPC is unreachable in practice -- dead surface over
-- trips destination/status/window for no caller.
--
-- board_trip_with_pin(UUID, TEXT) is the boolean boarding
-- wrapper retained for compatibility when
-- board_trip_with_pin_status landed (20261212103500). The meetup
-- client calls only the status RPC now; zero src/ callers and
-- no internal SQL callers remain, yet EXECUTE is still granted
-- to authenticated live. PIN boarding keeps exactly one entry
-- point, with its lockout/status semantics.
--
-- Fix: revoke EXECUTE on both from PUBLIC, anon and
-- authenticated. service_role keeps its grant for admin tooling;
-- function bodies stay so historical migrations and the
-- fresh-project bundle remain ordered, and re-enabling is a grant
-- away. Coordinator applies to Supabase; merging alone changes
-- nothing live.

REVOKE ALL ON FUNCTION public.get_trip_by_share_token(TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.board_trip_with_pin(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;

-- 2026-12-10 ~08:50 EET — Remy — Departure Rooms follow-up: table privileges.
-- Migration 20261210100000 created RLS policies but no GRANTs; PostgREST still
-- needs table-level privileges for the `authenticated` role (RLS policies gate
-- rows, they do not grant access). SECURITY DEFINER RPCs worked without them;
-- direct reads/inserts failed with "permission denied for table".
-- SELECT on all three tables (rows still gated by the RLS policies) and
-- INSERT on messages only (the chat insert policy checks membership, sender
-- and kind='user'). No UPDATE/DELETE: mutations go through the RPCs.
GRANT SELECT ON public.departure_rooms TO authenticated;
GRANT SELECT ON public.departure_room_members TO authenticated;
GRANT SELECT, INSERT ON public.departure_room_messages TO authenticated;

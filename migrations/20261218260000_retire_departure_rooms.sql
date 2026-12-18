-- Retire the departure-room surface (2026-12-18, Remy remy-work
-- audit hunt, NEXT QUEUE from pr-watch 13:55; Gemini web2api
-- upstream 401 known/reported, no copy/design change).
--
-- Taha closed #10: sonar + lobby are the gathering route, the
-- departure rooms («غرف المروّحين») are not shipping. Verified
-- on main + live 2026-12-18: zero src/ references to the six
-- room RPCs or the departure_room tables, yet EXECUTE is still
-- granted to authenticated on all six (live probe auth_exec=true
-- for each) and the tables still grant SELECT (rooms, members)
-- and SELECT+INSERT (messages) to authenticated. Live counts:
-- departure_rooms=0, departure_room_members=0,
-- departure_room_messages=0 -- the surface was never used.
-- Any signed-in student could still call join_or_create_room
-- and convert_room_to_trip directly through PostgREST and run
-- a whole parallel gathering flow that bypasses the sonar /
-- lobby rules the fleet has been hardening (waitlist offers,
-- one-active-trip, share-link membership), plus post room chat
-- messages outside lobby moderation/block checks.
--
-- Fix: revoke EXECUTE on the six RPCs and the RLS helper
-- is_departure_room_member from PUBLIC, anon and authenticated,
-- and revoke all table privileges on the three room tables
-- from PUBLIC, anon and authenticated. service_role keeps its
-- grants for admin tooling; function bodies, tables and
-- policies stay so historical migrations and the fresh-project
-- bundle remain ordered, and re-enabling is a grant away if
-- Taha ever revives rooms.
-- Coordinator applies to Supabase; merging alone changes nothing.

REVOKE ALL ON FUNCTION public.join_or_create_room(TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.convert_room_to_trip(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.leave_room(UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kick_member(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_room_meetup(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_open_rooms()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_departure_room_member(UUID)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON TABLE public.departure_rooms
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.departure_room_members
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.departure_room_messages
  FROM PUBLIC, anon, authenticated;

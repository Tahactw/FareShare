-- Enable RLS on campuses + campus_meetup_points (2026-12-11).
--
-- The init migration (20261209163000) enabled RLS on the other 10 tables but
-- never on these two, and no later migration did either — yet the init
-- DO-block grants SELECT/INSERT/UPDATE/DELETE on both tables to anon +
-- authenticated, and the anon key is public by design. The SELECT policies
-- on both tables (campuses_select_anon / meetup_points_select_anon,
-- is_active = true, plus the authenticated SELECT policies) were therefore
-- inert: anyone with the public anon key could INSERT/UPDATE/DELETE the
-- single campus row and all meetup points (delete the campus -> onboarding
-- loadCampus finds nothing; delete the points -> meetup picker empty, a
-- case the PR #100 round judged unreachable precisely because no writer
-- existed).
--
-- Enabling RLS activates the existing policies: anon reads active rows,
-- authenticated reads any row, and ALL writes via PostgREST are denied
-- (no INSERT/UPDATE/DELETE policy exists on either table). Nothing
-- legitimate breaks: the client only reads these tables (6 SELECT sites,
-- all covered by the policies), and seed + future migrations run as
-- postgres / service_role, which bypass RLS.

ALTER TABLE public.campuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campus_meetup_points ENABLE ROW LEVEL SECURITY;

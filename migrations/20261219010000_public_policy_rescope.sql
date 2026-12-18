-- Public-role RLS policy re-scope (pr-watch 2026-12-19 00:55,
-- NEXT QUEUE from 00:25, no open PRs; Gemini skipped per Taha
-- STOP SIGN-IN 22:02, NO copy/design change; Issues untouched).
--
-- Live catalog probe (2026-12-19): 47 policies in schema public
-- are still scoped TO PUBLIC (the CREATE POLICY default when no
-- TO clause is written) -- 19 SELECT, 13 INSERT, 11 UPDATE,
-- 4 DELETE. Every one of them is identity-scoped: own-row
-- (current_auth_user_id()), admin (current_user_is_admin()),
-- member/participant, or verified-student checks, so anon
-- (uid NULL) already gets nothing from them. The only policies
-- anon is meant to use are the three {anon} SELECTs (campuses,
-- campus_meetup_points, trips matching), which stay untouched,
-- as do the seven policies already scoped {authenticated} and
-- the storage policies.
--
-- TO PUBLIC also matches every future role and forces policy
-- expression evaluation for anon on every request; worse, it is
-- the same default-scope trap as the anon table grants cleaned
-- up in 20261218530000 -- if any of these expressions is ever
-- loosened, anon inherits it silently. Re-scope all 47 to
-- authenticated, matching their names and intent
-- (campuses_select_authenticated etc.). ALTER POLICY ... TO
-- changes only the role list; USING/WITH CHECK expressions are
-- untouched, so authenticated behavior is identical and
-- service_role (RLS-bypassing) is unaffected. No data change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER POLICY campus_meetup_points_select_authenticated ON public.campus_meetup_points TO authenticated;
ALTER POLICY campuses_select_authenticated ON public.campuses TO authenticated;
ALTER POLICY commute_intents_insert_own ON public.commute_intents TO authenticated;
ALTER POLICY commute_intents_select_own ON public.commute_intents TO authenticated;
ALTER POLICY commute_intents_update_own ON public.commute_intents TO authenticated;
ALTER POLICY "Room members post chat messages" ON public.departure_room_messages TO authenticated;
ALTER POLICY "Room members read departure room members" ON public.departure_room_members TO authenticated;
ALTER POLICY "Room members read departure room messages" ON public.departure_room_messages TO authenticated;
ALTER POLICY "Verified students read departure rooms" ON public.departure_rooms TO authenticated;
ALTER POLICY driver_subscriptions_insert_own ON public.driver_subscriptions TO authenticated;
ALTER POLICY driver_subscriptions_select_own_or_admin ON public.driver_subscriptions TO authenticated;
ALTER POLICY driver_subscriptions_update_own_or_admin ON public.driver_subscriptions TO authenticated;
ALTER POLICY safety_reports_insert_reporter ON public.safety_reports TO authenticated;
ALTER POLICY safety_reports_select_own_or_admin ON public.safety_reports TO authenticated;
ALTER POLICY safety_reports_update_admin ON public.safety_reports TO authenticated;
ALTER POLICY settlements_insert_payer ON public.settlements TO authenticated;
ALTER POLICY settlements_select_payer_or_payee ON public.settlements TO authenticated;
ALTER POLICY settlements_update_payer_or_payee ON public.settlements TO authenticated;
ALTER POLICY trip_live_positions_delete_own ON public.trip_live_positions TO authenticated;
ALTER POLICY trip_live_positions_insert_creator ON public.trip_live_positions TO authenticated;
ALTER POLICY trip_live_positions_select_members ON public.trip_live_positions TO authenticated;
ALTER POLICY trip_live_positions_update_creator ON public.trip_live_positions TO authenticated;
ALTER POLICY "Participants read lobby messages" ON public.trip_messages TO authenticated;
ALTER POLICY trip_messages_insert_active_participant ON public.trip_messages TO authenticated;
ALTER POLICY trip_participants_insert_creator_own ON public.trip_participants TO authenticated;
ALTER POLICY trip_participants_select_participant_or_creator ON public.trip_participants TO authenticated;
ALTER POLICY trip_participants_update_own ON public.trip_participants TO authenticated;
ALTER POLICY trip_waitlist_select_own ON public.trip_waitlist TO authenticated;
ALTER POLICY "Verified students read active matching trips" ON public.trips TO authenticated;
ALTER POLICY trips_delete_creator ON public.trips TO authenticated;
ALTER POLICY trips_insert_verified_creator ON public.trips TO authenticated;
ALTER POLICY trips_update_creator ON public.trips TO authenticated;
ALTER POLICY user_blocks_delete_own ON public.user_blocks TO authenticated;
ALTER POLICY user_blocks_insert_own ON public.user_blocks TO authenticated;
ALTER POLICY user_blocks_select_own ON public.user_blocks TO authenticated;
ALTER POLICY user_profiles_insert_own ON public.user_profiles TO authenticated;
ALTER POLICY user_profiles_select_own_or_admin ON public.user_profiles TO authenticated;
ALTER POLICY user_profiles_update_own ON public.user_profiles TO authenticated;
ALTER POLICY vehicles_delete_own ON public.vehicles TO authenticated;
ALTER POLICY vehicles_insert_own ON public.vehicles TO authenticated;
ALTER POLICY vehicles_select_admin ON public.vehicles TO authenticated;
ALTER POLICY vehicles_select_own ON public.vehicles TO authenticated;
ALTER POLICY vehicles_update_admin ON public.vehicles TO authenticated;
ALTER POLICY vehicles_update_own ON public.vehicles TO authenticated;
ALTER POLICY verification_submissions_insert_own ON public.verification_submissions TO authenticated;
ALTER POLICY verification_submissions_select_own_or_admin ON public.verification_submissions TO authenticated;
ALTER POLICY verification_submissions_update_admin ON public.verification_submissions TO authenticated;

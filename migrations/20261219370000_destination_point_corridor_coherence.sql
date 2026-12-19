-- Destination-point corridor coherence CHECKs (pr-watch
-- 2026-12-19 13:25, fleet PR #1132 held unchanged b5d3a29 on
-- the money-copy fix, no other open PRs; Gemini skipped per
-- Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design change;
-- Issues untouched).
--
-- destination_label is pinned to the 8 fixed corridors at the
-- table (20261219270000 trips, 20261219290000 intents), and
-- guard_trip_write re-pins a trip's destination_point from its
-- label on insert, but guard_intent_insert never pins the
-- intent point -- it is client-supplied -- and both guards
-- return NEW untouched for postgres/service_role/admin. So a
-- direct PostgREST intent (or a bypass write on either table)
-- could store label 'مدينة نصر' with a point anywhere on
-- earth. Matching ranks by ST_Distance(trip.destination_point,
-- intent.destination_point), so a forged point silently
-- matches the wrong corridor's trips and misses its own, and
-- the lobby tracking map centres on the forged point.
--
-- Fix: CHECKs pinning destination_point to exactly the
-- corridor point the client CORRIDORS list and guard_trip_write
-- already use for that label. Live probe 2026-12-19: 3 trips
-- + 3 intents, every point already the exact corridor point,
-- 0 violations.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_destination_point_corridor;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_destination_point_corridor
  CHECK (
    destination_point = extensions.ST_GeogFromText(
      CASE destination_label
        WHEN 'مدينة نصر' THEN 'POINT(31.326 30.0566)'
        WHEN 'الكوربة ومصر الجديدة' THEN 'POINT(31.3256 30.0919)'
        WHEN 'التجمع الخامس' THEN 'POINT(31.4289 30.0074)'
        WHEN 'المعادي' THEN 'POINT(31.2769 29.9602)'
        WHEN 'الدقي والزمالك' THEN 'POINT(31.2119 30.0383)'
        WHEN 'الرحاب' THEN 'POINT(31.4873 30.0561)'
        WHEN 'مدينتي' THEN 'POINT(31.63 30.0917)'
        WHEN 'العبور' THEN 'POINT(31.4733 30.229)'
      END
    )
  );

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_destination_point_corridor;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_destination_point_corridor
  CHECK (
    destination_point = extensions.ST_GeogFromText(
      CASE destination_label
        WHEN 'مدينة نصر' THEN 'POINT(31.326 30.0566)'
        WHEN 'الكوربة ومصر الجديدة' THEN 'POINT(31.3256 30.0919)'
        WHEN 'التجمع الخامس' THEN 'POINT(31.4289 30.0074)'
        WHEN 'المعادي' THEN 'POINT(31.2769 29.9602)'
        WHEN 'الدقي والزمالك' THEN 'POINT(31.2119 30.0383)'
        WHEN 'الرحاب' THEN 'POINT(31.4873 30.0561)'
        WHEN 'مدينتي' THEN 'POINT(31.63 30.0917)'
        WHEN 'العبور' THEN 'POINT(31.4733 30.229)'
      END
    )
  );

-- Trip seat + corridor coherence CHECKs (pr-watch 2026-12-19
-- 09:55, fleet PR #1132 held unchanged b5d3a29 on money-copy
-- fix, no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Audit vs code + live probe (3 trips, 0 violations on every arm):
-- 1. seats_available <= total_seats lived only in writers:
--    guard_trip_write raises on insert over total, pins driver
--    trips to seats_available = total_seats and splits to
--    LEAST(seats_available, 3) of 4, reserve decrements only
--    when enough seats remain, leave/waitlist restores cap at
--    LEAST(total_seats, ...). The table only checked
--    seats_available >= 0, so an admin/service write (guard
--    bypass) or a guard replacement could store more open
--    seats than the car/group has -- sonar would advertise
--    phantom seats and reserve_trip_seat (seats_available-only
--    check) would admit riders past capacity into the lobby.
-- 2. rider_split total_seats = 4 (Taha's 4-slot group) lived
--    only in guard_trip_write + both publish clients; the
--    table CHECK is 1..6 for driver cars. The room-convert
--    writer that used a member count is retired (EXECUTE
--    revoked 20261218260000, rooms closed by Taha), so 4 is
--    exactly the live writer form.
-- 3. destination_label corridor whitelist: guard_trip_write
--    canonicalizes client inserts through the 8 fixed
--    corridors and raises invalid_destination otherwise
--    (label/point were client-forgeable); the table only
--    capped label length, so a bypass write could park a
--    trip on an invented destination no intent matches.
--    Adding a corridor already requires a guard migration.
-- 4. max_wait_minutes picker range 5..30: guard clamps every
--    client insert to 5..30 and ties the window end to it;
--    the table still allowed 60, so a bypass write could
--    state a 60-minute wait the picker never promised.
--
-- Fix: CHECKs at exactly the writer forms.
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_seats_available_le_total;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_seats_available_le_total
  CHECK (seats_available <= total_seats);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_split_total_seats;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_split_total_seats
  CHECK (trip_mode <> 'rider_split' OR total_seats = 4);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_destination_corridor;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_destination_corridor
  CHECK (destination_label IN (
    'مدينة نصر',
    'الكوربة ومصر الجديدة',
    'التجمع الخامس',
    'المعادي',
    'الدقي والزمالك',
    'الرحاب',
    'مدينتي',
    'العبور'
  ));

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_max_wait_picker;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_max_wait_picker
  CHECK (max_wait_minutes BETWEEN 5 AND 30);

-- Trip mode coherence CHECKs (pr-watch 2026-12-19 04:55,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- A trip's mode determines its vehicle and price shape:
-- driver_carpool always has the driver's one verified car and a
-- positive cash price per seat; rider_split never has a vehicle
-- or a per-seat price (the fare is split from the actual total).
-- That coherence currently lives ONLY in guard_trip_write
-- (driver price required + verified-vehicle lookup, rider_split
-- vehicle_id pinned NULL; live-verified in 20261218270000) and
-- in the publish clients / room-convert RPC, which all insert
-- exactly that shape. The table itself only checks the mode
-- enum and price 0..5000-or-NULL, so the admin/service bypass
-- in the guard -- or a future guard replacement -- could store
-- a priceless driver trip (sonar hides the price, settlement
-- computes a 0 share), a driver trip with no car (trust card
-- and tracking have nothing to show), or a split carrying a
-- vehicle/price the split math never agreed to.
--
-- Fix: one CHECK at exactly the mode-coherent forms. Existing
-- rows validate (live probe 2026-12-19: 3 trips, 0 driver rows
-- without vehicle/price, 0 split rows with vehicle/price);
-- every legitimate write path already stores this shape
-- (commute/new + matches publish flows, room-convert RPC
-- price/vehicle gates in 20261218020000).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_mode_coherence;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_mode_coherence
  CHECK (
    (
      trip_mode = 'driver_carpool'
      AND vehicle_id IS NOT NULL
      AND price_per_seat_egp IS NOT NULL
      AND price_per_seat_egp > 0
    )
    OR (
      trip_mode = 'rider_split'
      AND vehicle_id IS NULL
      AND price_per_seat_egp IS NULL
    )
  );

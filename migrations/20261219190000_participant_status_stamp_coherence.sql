-- Participant status/stamp coherence (pr-watch 2026-12-19 07:25).
--
-- arrived_at / boarded_at are proof stamps: guard_settlement_insert
-- counts boarded_at IS NOT NULL as a boarded seat in the fare
-- denominator, and meetup/summary render both stamps as fact.
-- Their pairing with status lived only in the writers:
--   * guard_participant_insert nulls both stamps;
--     reserve_trip_seat reactivation nulls both again.
--   * guard_participant_update server-stamps arrived_at = now()
--     only on the confirmed -> arrived_meetup self-arrival write
--     and pins both stamps to OLD on every other direct write.
--   * board_trip_with_pin_status is the only boarding writer: it
--     requires status = 'arrived_meetup' and sets
--     status = 'boarded', boarded_at = now() (arrived_at kept).
--   * close_participants_on_trip_completed flips only
--     confirmed + boarded_at IS NULL rows to 'no_show'.
-- The table itself only paired cancelled_at with 'cancelled'
-- (chk_participants_cancelled_stamp), so an admin/service write
-- or a writer replacement could store a confirmed row carrying
-- boarding proof (fare denominator), an arrived_meetup row with
-- no arrival stamp, a boarded row nobody PIN-boarded, or a
-- no_show row that had in fact arrived/boarded.
--
-- completed / cancelled stay unconstrained: the host/driver row
-- completes without boarding stamps, and a cancelled row may
-- legitimately carry arrival/boarding proof from before leaving.
-- Live probe 2026-12-19: 4 rows, 0 incoherent under this form.

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_status_stamp_coherence;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_status_stamp_coherence CHECK (
    (status IN ('requested', 'confirmed', 'no_show')
      AND arrived_at IS NULL
      AND boarded_at IS NULL)
    OR (status = 'arrived_meetup'
      AND arrived_at IS NOT NULL
      AND boarded_at IS NULL)
    OR (status = 'boarded'
      AND arrived_at IS NOT NULL
      AND boarded_at IS NOT NULL)
    OR status IN ('completed', 'cancelled')
  );

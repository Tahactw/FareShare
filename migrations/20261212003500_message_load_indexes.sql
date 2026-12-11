-- 2026-12-12 lobby message load cap (remy-work): the lobby polls every
-- 2s and each poll fetched ALL trip_messages for the trip with no
-- limit, and no (trip_id, created_at) index existed (only
-- sender_id/created_at for the rate-limit guard), so every poll
-- scanned/filtered the growing table and re-downloaded the whole
-- history to every member. The client now loads the latest 200
-- (created_at DESC, id DESC tiebreak); these indexes serve that
-- query and the equivalent room-messages load.
CREATE INDEX IF NOT EXISTS idx_trip_messages_trip_created
  ON public.trip_messages (trip_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_departure_room_messages_room_created
  ON public.departure_room_messages (room_id, created_at DESC, id DESC);

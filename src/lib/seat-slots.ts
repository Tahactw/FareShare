// Seat-circle math for the sonar info sheet.
//
// rider_split: total_seats is 4 students including the host, and
// seats_available counts the still-empty places of those 4.
// driver_carpool: total_seats counts PASSENGER seats only (1..6) and
// seats_available starts equal to it — the driver never decrements it.
// So a driver trip has 1 + total_seats people slots (driver first),
// and occupied = slotCount - seats_available in both modes.
export function sonarSeatSlots(
  isDriver: boolean,
  totalSeats: number | null | undefined,
  seatsAvailable: number,
): { slotCount: number; occupied: number } {
  const passengerSeats =
    typeof totalSeats === 'number' &&
    Number.isInteger(totalSeats) &&
    totalSeats >= 1
      ? Math.min(6, totalSeats)
      : // Enrichment failed / unknown: mirror the /home sonar fallback
        // 1 + (total_seats || 3), i.e. a typical 3-passenger car.
        3;
  const slotCount = isDriver ? 1 + passengerSeats : 4;
  // The creator (driver / split host) is always in the group, so at
  // least one slot is occupied even if seats_available is corrupt.
  const occupied = Math.min(
    slotCount,
    Math.max(1, slotCount - seatsAvailable),
  );
  return { slotCount, occupied };
}

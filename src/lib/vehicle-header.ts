// Issue #988: lobby vehicle header (Uber/Lyft ride-details pattern).
// Data comes only from the members-gated get_trip_vehicle RPC — plate
// is never read from trips/vehicles directly and never shown pre-join.
export type VehicleHeaderRow = {
  make?: unknown;
  model?: unknown;
  model_year?: unknown;
  color?: unknown;
  plate_number?: unknown;
};

export type VehicleHeader = { label: string; plate: string | null };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function formatVehicleHeader(
  row: VehicleHeaderRow | null | undefined,
): VehicleHeader | null {
  if (!row) return null;
  const year =
    typeof row.model_year === 'number' && row.model_year > 0
      ? String(row.model_year)
      : text(row.model_year);
  const label = [text(row.color), text(row.make), text(row.model), year]
    .filter(Boolean)
    .join(' ');
  const plate = text(row.plate_number) || null;
  if (!label && !plate) return null;
  return { label: label || 'عربية السائق', plate };
}

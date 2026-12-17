// One-tap repeat-last-trip shortcut (issue #816).
//
// The commute form is zone-only (Taha, 2026-12-10): a trip's
// destination_label / dropoff_label is one of the corridor labels the
// form offers as chips, and the form can only prefill a zone it knows.
// A legacy free-text destination therefore never becomes a repeat card
// promising a prefill the form cannot deliver. These labels must match
// CORRIDORS in src/app/commute/new/page.tsx — tests/repeat-last-trip
// guards the drift.
export const REPEAT_DESTINATION_LABELS = [
  "مدينة نصر",
  "الكوربة ومصر الجديدة",
  "التجمع الخامس",
  "المعادي",
  "الدقي والزمالك",
  "الرحاب",
  "مدينتي",
  "العبور",
] as const;

export type RepeatTripRow = {
  // The student's own drop-off zone when they joined someone else's
  // trip; falls back to the trip's destination zone.
  dropoff_label?: string | null;
  destination_label?: string | null;
  meetup_point_id?: string | null;
  status?: string | null;
  created_at?: string | null;
  departure_window_end?: string | null;
};

export type RepeatLastTrip = {
  destination: string;
  meetupPointId: string | null;
};

function repeatDestination(row: RepeatTripRow): string | null {
  const label = (row.dropoff_label ?? row.destination_label ?? "").trim();
  return (REPEAT_DESTINATION_LABELS as readonly string[]).includes(label)
    ? label
    : null;
}

// A trip is repeatable history once it is over: completed, or created
// earlier with its departure window already ended (expired matching /
// locked groups the student never rode). A live trip (matching or
// locked with time left, boarding, in progress) is the active-group
// card's job — offering "repeat" beside it would invite a duplicate
// the one-active-trip guard then rejects. Cancelled trips are not
// history to repeat either: leaving is the only exit, and a cancelled
// row says the student chose out of that trip.
function isRepeatableHistory(row: RepeatTripRow, now: number): boolean {
  if (row.status === "completed") return true;
  if (row.status === "cancelled") return false;
  if (row.status === "boarding" || row.status === "in_progress") {
    return false;
  }
  const end = row.departure_window_end
    ? new Date(row.departure_window_end).getTime()
    : Number.NaN;
  return Number.isFinite(end) && end <= now;
}

export function pickRepeatLastTrip(
  rows: RepeatTripRow[],
  now: number = Date.now(),
): RepeatLastTrip | null {
  const candidates = rows
    .filter((row) => isRepeatableHistory(row, now))
    .map((row) => ({ row, destination: repeatDestination(row) }))
    .filter(
      (entry): entry is { row: RepeatTripRow; destination: string } =>
        entry.destination !== null,
    )
    .sort((a, b) =>
      (b.row.created_at ?? "").localeCompare(a.row.created_at ?? ""),
    );
  const latest = candidates[0];
  if (!latest) return null;
  return {
    destination: latest.destination,
    meetupPointId: isMeetupPointId(latest.row.meetup_point_id)
      ? latest.row.meetup_point_id
      : null,
  };
}

// Meetup point ids travel in the repeat deep link; only a uuid-shaped
// id is ever honoured, and the form re-validates it against the
// student's campus + is_active before using it.
export function isMeetupPointId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

export function buildRepeatHref(
  trip: RepeatLastTrip,
  options: { driverMode?: boolean } = {},
): string {
  const params = new URLSearchParams({
    dest: trip.destination,
    repeat: "1",
  });
  if (trip.meetupPointId) params.set("meetup", trip.meetupPointId);
  if (options.driverMode) params.set("mode", "drive");
  return `/commute/new?${params.toString()}`;
}

export type RepeatPrefill =
  | { kind: "draft"; destination: string; notice: string | null }
  | { kind: "repeat"; destination: string; notice: string }
  | { kind: "none"; destination: null; notice: null };

// Prefill precedence on /commute/new (issue #816 acceptance): a saved
// draft is the student's own newer editing session, so a repeat /
// deep-link destination never overrides it silently — the draft zone
// stays selected and a notice says so. With no draft zone, the repeat
// destination prefills the form (still editable) with its own notice,
// so the prefill is never silent either. Only the zone is prefilled:
// departure is always now and seats/price are chosen fresh, never
// copied stale from the old trip.
export function resolveRepeatPrefill(input: {
  draftDestination: string | null;
  destParam: string | null;
}): RepeatPrefill {
  const dest =
    input.destParam &&
    (REPEAT_DESTINATION_LABELS as readonly string[]).includes(
      input.destParam,
    )
      ? input.destParam
      : null;
  if (input.draftDestination) {
    return {
      kind: "draft",
      destination: input.draftDestination,
      notice:
        dest && dest !== input.draftDestination
          ? `عندك مسودة محفوظة لـ${input.draftDestination}، رجّعناها زي ما هي. لو عايز تكرر مشوار ${dest} اختارها من المناطق تحت.`
          : null,
    };
  }
  if (dest) {
    return {
      kind: "repeat",
      destination: dest,
      notice: `اخترنا ${dest} من مشوارك اللي فات — تقدر تغيّر المنطقة، ووقت الانتظار هتختاره بنفسك.`,
    };
  }
  return { kind: "none", destination: null, notice: null };
}

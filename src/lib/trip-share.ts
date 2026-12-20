// Share/invite a trip (issue #829). The payload is built from a closed
// set of fields — trip id, destination label, departure window — so
// member names, phone numbers, exact coordinates and live-tracking
// data cannot enter the shared text by construction. There is no
// parameter for them, and the builder reads nothing else off its
// input. The link always uses the canonical site origin (the same
// one layout metadata and the onboarding share use), never the
// current origin, so a preview/localhost session cannot leak a dead
// link into a classmate's chat. The lobby behind the link keeps its
// own access control: guests see no roster/chat (RLS), a verified
// non-member gets the join button, and tracking stays members-only.

// Canonical origin, matching src/app/layout.tsx metadataBase and the
// onboarding share URL.
export const TRIP_SHARE_ORIGIN = "https://fare-share.me";

export type TripShareInput = {
  tripId: string;
  destinationLabel: string | null | undefined;
  departureWindowStart: string | null | undefined;
  departureWindowEnd: string | null | undefined;
  status: string | null | undefined;
  seatsAvailable: number | null | undefined;
  // Public trip policy (shown on the home sonar to guests): a
  // بنات بس / ولاد بس trip must say so in the invite, or classmates
  // who cannot join get sent to a dead end.
  genderPolicy?: string | null | undefined;
};

export type TripSharePayload = {
  title: string;
  text: string;
  url: string;
};

// Joinable means exactly what reserve_trip_seat accepts: status
// 'matching' (a 'locked' trip has closed booking — «الحجز قفل» — and
// the RPC rejects it), at least one seat left, and the departure
// window not yet ended. Inviting classmates to anything else sends
// them to a join button that cannot work. The window columns are
// NOT NULL in the schema, so an unparseable end is corrupt data and
// must not be invited to either.
export function isTripShareable(
  input: Pick<
    TripShareInput,
    "status" | "seatsAvailable" | "departureWindowEnd"
  >,
  nowMs: number = Date.now(),
): boolean {
  if (input.status !== "matching") return false;
  if (
    typeof input.seatsAvailable !== "number" ||
    !Number.isFinite(input.seatsAvailable) ||
    input.seatsAvailable <= 0
  ) {
    return false;
  }
  const endMs = Date.parse(input.departureWindowEnd ?? "");
  return Number.isFinite(endMs) && endMs > nowMs;
}

// Honest Egyptian Arabic for why the invite is unavailable, or null
// while the trip is shareable. No cancel-trip copy: leaving is the
// only exit, and a legacy terminal status just reads as unavailable.
export function tripShareUnavailableReason(
  input: Pick<
    TripShareInput,
    "status" | "seatsAvailable" | "departureWindowEnd"
  >,
  nowMs: number = Date.now(),
): string | null {
  if (isTripShareable(input, nowMs)) return null;
  switch (input.status) {
    case "matching": {
      const endMs = Date.parse(input.departureWindowEnd ?? "");
      if (!Number.isFinite(endMs) || endMs <= nowMs) {
        return "وقت الانضمام للرحلة دي عدى، فالدعوة قفلت.";
      }
      return "المقاعد اكتملت، فالدعوة قفلت.";
    }
    case "locked":
      return "الحجز قفل للرحلة دي، فالدعوة قفلت.";
    case "boarding":
      return "التجمع بدأ، فالدعوة قفلت.";
    case "in_progress":
      return "الرحلة اتحركت، فالدعوة قفلت.";
    case "completed":
      return "الرحلة خلصت، فالدعوة قفلت.";
    default:
      return "الدعوة مش متاحة للرحلة دي دلوقتي.";
  }
}

// The destination label is creator-entered text. A student could type
// a phone number, a maps link or raw coordinates into it, and none of
// that may ride along in a public invite. Strip URLs, email/InstaPay
// handles, coordinate-like decimals (3+ fractional digits is ~111 m
// precision), and any digit run long enough to be a phone number,
// while keeping short numbers that belong in an area name
// («الحي ٧», «بوابة 3»). The digit class spans Latin, Arabic-Indic,
// Extended Arabic-Indic and fullwidth digits, and the separator class
// every grouping punctuation a typed phone uses (space/dash/dot/
// slash/underscore/parens/plus/comma and the Arabic comma and
// decimal/thousands separators): allowing only spaces/dashes let
// 0100.123.4567, 0100/123/4567 and +20_100_123_4567 walk straight
// into the invite. Zero-width/bidi marks are removed first so they
// cannot split a run invisibly.
const LABEL_DIGIT = "[0-9٠-٩۰-۹０-９]";
function sanitizeDestinationLabel(value: string): string {
  const cleaned = value
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/www\.\S+/gi, " ")
    .replace(/[^\s@]+@[^\s@]+/g, " ")
    // Digit run before the coordinate rule: 0100.123.4567 must go as
    // one phone, not as a "coordinate" 0100.123 leaving .4567 behind.
    .replace(
      new RegExp(
        `${LABEL_DIGIT}(?:[\\s\\-._/()+،٫٬:;|\\\\]*${LABEL_DIGIT}){6,}`,
        "g",
      ),
      " ",
    )
    .replace(new RegExp(`${LABEL_DIGIT}+[.٫]${LABEL_DIGIT}{3,}`, "g"), " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s—–\-،,+()/._]+|[\s—–\-،,+()/._]+$/g, "")
    .trim();
  return cleaned.slice(0, 80).trim();
}

function cairoDayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(date);
}

function formatCairoDayTime(date: Date): string {
  return new Intl.DateTimeFormat("ar-EG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(date);
}

function formatCairoTime(date: Date): string {
  return new Intl.DateTimeFormat("ar-EG", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(date);
}

// Departure window in Cairo wall-clock time (a device in another
// timezone must not shift the meetup time it forwards), same shape
// as the home card: weekday + date + time, so a tomorrow trip never
// reads as today.
function formatDepartureWindow(
  startValue: string | null | undefined,
  endValue: string | null | undefined,
): string | null {
  const startMs = Date.parse(startValue ?? "");
  const endMs = Date.parse(endValue ?? "");
  const start = Number.isFinite(startMs) ? new Date(startMs) : null;
  const end = Number.isFinite(endMs) ? new Date(endMs) : null;
  if (start && end && endMs > startMs) {
    if (cairoDayKey(start) === cairoDayKey(end)) {
      return `التحرك ${formatCairoDayTime(start)} لحد ${formatCairoTime(end)}`;
    }
    return `التحرك من ${formatCairoDayTime(start)} لحد ${formatCairoDayTime(end)}`;
  }
  if (start) return `التحرك ${formatCairoDayTime(start)}`;
  if (end) return `آخر موعد للانضمام ${formatCairoDayTime(end)}`;
  return null;
}

export function buildTripSharePayload(
  input: TripShareInput,
): TripSharePayload | null {
  const tripId = (input.tripId ?? "").trim();
  if (!tripId) return null;
  const url = `${TRIP_SHARE_ORIGIN}/trips/${encodeURIComponent(tripId)}/lobby`;
  const destination = sanitizeDestinationLabel(input.destinationLabel ?? "");
  const route = destination
    ? `رحلة من جامعة هليوبوليس لـ ${destination}`
    : "رحلة راجعة من جامعة هليوبوليس";
  const windowLabel = formatDepartureWindow(
    input.departureWindowStart,
    input.departureWindowEnd,
  );
  const policy =
    input.genderPolicy === "female_only"
      ? " الرحلة دي للبنات بس."
      : input.genderPolicy === "male_only"
        ? " الرحلة دي للولاد بس."
        : "";
  const text = windowLabel
    ? `في ${route} على FareShare، ${windowLabel}.${policy} لو راجع نفس الاتجاه، افتح اللينك وانضم:\n${url}`
    : `في ${route} على FareShare.${policy} لو راجع نفس الاتجاه، افتح اللينك وانضم:\n${url}`;
  return { title: "FareShare", text, url };
}

export type TripShareOutcome = "shared" | "copied" | "aborted" | "failed";

export type TripShareEnv = {
  share?: (data: TripSharePayload) => Promise<void>;
  canShare?: (data: TripSharePayload) => boolean;
  clipboardWrite?: (text: string) => Promise<void>;
  legacyCopy?: (text: string) => boolean;
};

// One tap, honest outcome. Native share sheet first; dismissing it
// (AbortError) is the user's choice, not a failure, and must not
// silently copy instead. Any other share failure — and browsers or
// in-app webviews without navigator.share — falls back to copying
// the full invite text, clipboard API first, then the legacy
// textarea path. Only when every path fails does the caller show
// the link for manual copying.
export async function shareTripInvite(
  payload: TripSharePayload,
  env: TripShareEnv,
): Promise<TripShareOutcome> {
  if (env.share && (!env.canShare || env.canShare(payload))) {
    try {
      await env.share(payload);
      return "shared";
    } catch (error) {
      const name =
        typeof error === "object" && error !== null
          ? (error as { name?: unknown }).name
          : undefined;
      if (name === "AbortError") return "aborted";
      // Fall through to copying so the invite still gets out.
    }
  }
  if (env.clipboardWrite) {
    try {
      await env.clipboardWrite(payload.text);
      return "copied";
    } catch {
      // Permission denied / non-secure context: legacy path next.
    }
  }
  if (env.legacyCopy) {
    try {
      if (env.legacyCopy(payload.text)) return "copied";
    } catch {
      // Fall through to the honest failure below.
    }
  }
  return "failed";
}

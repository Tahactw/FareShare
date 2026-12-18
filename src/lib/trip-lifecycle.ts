// Creator trip lifecycle (lobby). The DB trigger only allows the forward
// chain matching -> locked -> boarding -> in_progress -> completed and
// silently pins status on any other jump, and RLS lets only the creator
// update the trip row — so this map is the single UI source for the next
// step. Expired matching/locked trips get no step: nothing auto-expires
// them, leave is still open there, and advancing an old trip into
// boarding would block the creator from publishing (guard_one_active_trip
// ignores the window for boarding/in_progress). boarding/in_progress
// always keep their step, window or not, so the creator can always finish
// and clear that block. Terminal/unknown statuses get no step.
export type TripLifecycleStep = {
  next: "locked" | "boarding" | "in_progress" | "completed";
  label: string;
  confirmLabel: string;
  hint: string;
};

export function tripLifecycleStep(
  status: string,
  windowEnded: boolean,
): TripLifecycleStep | null {
  switch (status) {
    case "matching":
      if (windowEnded) return null;
      return {
        next: "locked",
        label: "اقفل الحجز",
        confirmLabel: "متأكد؟ اقفل الحجز",
        hint: "لما تقفل الحجز، محدش جديد هيقدر ينضم للرحلة.",
      };
    case "locked":
      if (windowEnded) return null;
      return {
        next: "boarding",
        label: "ابدأ الركوب",
        confirmLabel: "متأكد؟ ابدأ الركوب",
        hint: "ابدأ الركوب لما توصلوا نقطة التجمع، عشان الطلبة تسجّل وصولها وركوبها بالكود.",
      };
    case "boarding":
      return {
        next: "in_progress",
        label: "ابدأ الرحلة",
        confirmLabel: "متأكد؟ ابدأ الرحلة",
        hint: "ابدأ الرحلة بعد ما تتأكد مين ركب فعلًا — اللي ما أكّدش الكود مش هيتحسب راكب.",
      };
    case "in_progress":
      return {
        next: "completed",
        label: "انهي الرحلة",
        confirmLabel: "متأكد؟ انهي الرحلة",
        hint: "انهي الرحلة لما توصلوا، عشان تقدر تنزّل رحلة جديدة لو باقي شروط النشر متوفرة.",
      };
    default:
      return null;
  }
}

// Issue #953: governed exit from an abandoned boarding trip, plus the
// stale-trip sweep criteria. These pure helpers mirror the database
// rules in migrations/20261218010000_boarding_cancel_and_stale_sweep.sql
// exactly — the DB is the enforcement, this is only what the UI shows.
// Cancellation is boarding-only and only while nobody has actually
// boarded; a boarded passenger can never be cancelled away, and an
// in_progress trip is finished through the forward chain, not cancelled.
export const BOARDING_STALE_MS = 45 * 60 * 1000;
export const IN_PROGRESS_UNBOARDED_STALE_MS = 2 * 60 * 60 * 1000;

export function canCancelBoardingTrip(
  status: string,
  anyPassengerBoarded: boolean,
): boolean {
  return status === "boarding" && !anyPassengerBoarded;
}

// Would expire_stale_trips() close this trip right now? lastActivityMs
// is the latest of trip update, boarding, chat message and live
// position. A genuinely active trip (recent activity) is never swept,
// and neither is a trip with a boarded passenger.
export function isStaleTripSweepable(input: {
  status: string;
  anyPassengerBoarded: boolean;
  lastActivityMs: number;
  nowMs: number;
}): boolean {
  if (input.anyPassengerBoarded) return false;
  if (!Number.isFinite(input.lastActivityMs)) return false;
  const idleMs = input.nowMs - input.lastActivityMs;
  if (input.status === "boarding") return idleMs >= BOARDING_STALE_MS;
  if (input.status === "in_progress") {
    return idleMs >= IN_PROGRESS_UNBOARDED_STALE_MS;
  }
  return false;
}

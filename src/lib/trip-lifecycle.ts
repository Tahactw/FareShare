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
  tripMode?: string | null,
): TripLifecycleStep | null {
  // Taha 2026-12-20 (#1452): student groups are ONE step — gather,
  // close booking, done. No boarding PIN / start / finish steps:
  // they order their own car. Driver trips keep the full chain
  // (rider confirmation matters there).
  const isStudentGroup = tripMode === "rider_split";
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
      if (isStudentGroup || windowEnded) return null;
      return {
        next: "boarding",
        label: "ابدأ الركوب",
        confirmLabel: "متأكد؟ ابدأ الركوب",
        hint: "ابدأ الركوب لما توصلوا نقطة التجمع، عشان الطلبة تسجّل وصولها وركوبها بالكود.",
      };
    case "boarding":
      if (isStudentGroup) return null;
      return {
        next: "in_progress",
        label: "ابدأ الرحلة",
        confirmLabel: "متأكد؟ ابدأ الرحلة",
        hint: "ابدأ الرحلة بعد ما تتأكد مين ركب فعلًا — اللي ما أكّدش الكود مش هيتحسب راكب.",
      };
    case "in_progress":
      if (isStudentGroup) return null;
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

// #1460: a student group must never trap its members. Student groups
// have no start/finish chain after gathering, so leaving stays open in
// every non-terminal state (including legacy boarding/in_progress rows);
// leave_trip transfers admin or closes an empty group. Driver trips keep
// the pre-boarding exit gate because riders/driver have a finish step.
export function canLeaveTrip({
  status,
  tripMode,
  isCreator,
  hasActiveParticipant,
  isPreview = false,
}: {
  status: string;
  tripMode?: string | null;
  isCreator: boolean;
  hasActiveParticipant: boolean;
  isPreview?: boolean;
}): boolean {
  if (isPreview) {
    return isCreator && (status === "matching" || status === "locked");
  }
  if (!isCreator && !hasActiveParticipant) return false;
  if (status === "matching" || status === "locked") return true;
  return (
    tripMode === "rider_split" &&
    (status === "boarding" || status === "in_progress")
  );
}

// #1460 follow-up: the student-group admin can change the campus meetup
// point beside «التجمع عند …» in every non-terminal state, including
// «التجمع بدأ»; members pick the new point up on the lobby poll. Driver
// trips keep the matching/locked gate.
export function canChangeMeetupPoint({
  status,
  tripMode,
  isCreator,
  isPreview = false,
}: {
  status: string;
  tripMode?: string | null;
  isCreator: boolean;
  isPreview?: boolean;
}): boolean {
  if (!isCreator || isPreview) return false;
  if (status === "matching" || status === "locked") return true;
  return (
    tripMode === "rider_split" &&
    (status === "boarding" || status === "in_progress")
  );
}

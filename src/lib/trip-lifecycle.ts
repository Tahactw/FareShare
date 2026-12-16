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
        hint: "ابدأ الركوب لما الكل يبقى عند نقطة التجمع.",
      };
    case "boarding":
      return {
        next: "in_progress",
        label: "ابدأ الرحلة",
        confirmLabel: "متأكد؟ ابدأ الرحلة",
        hint: "ابدأ الرحلة لما الكل يركب.",
      };
    case "in_progress":
      return {
        next: "completed",
        label: "انهي الرحلة",
        confirmLabel: "متأكد؟ انهي الرحلة",
        hint: "انهي الرحلة لما توصلوا، عشان تقدر تنزّل رحلة جديدة.",
      };
    default:
      return null;
  }
}

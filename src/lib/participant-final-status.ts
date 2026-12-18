// Issue #956: final participant status when a trip completes.
// Mirrors close_participants_on_trip_completed
// (migration 20261218040000) exactly; the DB trigger is enforcement,
// this is for UI labels/history.
export type FinalParticipantStatus =
  | "completed"
  | "no_show"
  | "cancelled"
  | "unchanged";

export function finalParticipantStatus(input: {
  status: string;
  boardedAt: string | null | undefined;
  isCreator: boolean;
  role: string;
}): FinalParticipantStatus {
  if (["cancelled", "completed", "no_show"].includes(input.status)) {
    return "unchanged";
  }
  if (
    input.status === "boarded" ||
    Boolean(input.boardedAt) ||
    input.isCreator ||
    input.role === "driver" ||
    input.role === "split_host"
  ) {
    return "completed";
  }
  if (input.status === "confirmed") return "no_show";
  if (input.status === "arrived_meetup" || input.status === "requested") {
    return "cancelled";
  }
  return "unchanged";
}

export function finalStatusLabel(status: string): string {
  switch (status) {
    case "completed":
      return "كمّل المشوار";
    case "no_show":
      return "ما حضرش";
    case "cancelled":
      return "اتلغى";
    case "boarded":
      return "ركب";
    case "arrived_meetup":
      return "وصل نقطة التجمع";
    case "confirmed":
      return "حاجز";
    default:
      return "راكب";
  }
}

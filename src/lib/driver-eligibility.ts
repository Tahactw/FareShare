// Publishability eligibility (2026-12-17, Gemini GO-WITH-EDITS):
// driver_status='verified' alone does not let a driver publish —
// he also needs a verified student account and a verified car.
// Selling the subscription before both exist burns paid calendar
// days he cannot use. The DB guard
// (20261217110000_subscription_publishable_gate) is the belt; this
// is the client truth so pay prompts/claims never promise a car
// that is not verified. Gate order per Gemini: student first.
export type DriverEligibility = {
  studentVerified: boolean;
  // vehicles.verification_status of the driver's car, null = no car.
  vehicleStatus: string | null;
};

export function driverPublishable(e: DriverEligibility | null): boolean {
  // null = unknown/preview: never block on an unread state (the DB
  // guard still refuses the insert if he truly is not ready).
  return (
    e === null ||
    (e.studentVerified && e.vehicleStatus === "verified")
  );
}

// Subscription step gate for driver surfaces (vehicles journey,
// activation pitches): the pay step opens only for a verified driver
// who can actually publish — verified student + verified car (the
// 2026-12-17 publishability gate). Gate order per Gemini: student
// first, then the car. Unknown student status (null, read failure)
// fails closed: never pitch payment on an unread state.
export type SubscriptionStepGate =
  | "open"
  | "locked_driver"
  | "locked_student"
  | "locked_no_vehicle"
  | "locked_vehicle_rejected"
  | "locked_vehicle_pending";

export function subscriptionStepGate(
  driverStatus: string,
  studentStatus: string | null,
  vehicleStatus: string | null,
): SubscriptionStepGate {
  if (driverStatus !== "verified") return "locked_driver";
  if (studentStatus !== "verified") return "locked_student";
  if (vehicleStatus === null) return "locked_no_vehicle";
  if (vehicleStatus === "rejected") return "locked_vehicle_rejected";
  if (vehicleStatus !== "verified") return "locked_vehicle_pending";
  return "open";
}

type DbLike = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        val: string,
      ) => {
        maybeSingle: () => PromiseLike<{
          data: Record<string, unknown> | null;
          error: unknown;
        }>;
        order: (
          col: string,
          opts: { ascending: boolean },
        ) => {
          // Second order = the id tiebreak on equal created_at.
          order: (
            col: string,
            opts: { ascending: boolean },
          ) => {
            limit: (n: number) => PromiseLike<{
              data: Record<string, unknown>[] | null;
              error: unknown;
            }>;
          };
        };
      };
    };
  };
};

/** Read student + vehicle state; null on any read failure. */
export async function loadDriverEligibility(
  db: unknown,
  userId: string,
): Promise<DriverEligibility | null> {
  const client = db as DbLike;
  const [profileRes, vehicleRes] = await Promise.all([
    client
      .from("user_profiles")
      .select("student_status")
      .eq("user_id", userId)
      .maybeSingle(),
    client
      .from("vehicles")
      .select("verification_status")
      .eq("driver_id", userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1),
  ]);
  if (profileRes.error || vehicleRes.error) return null;
  return {
    studentVerified: profileRes.data?.student_status === "verified",
    vehicleStatus:
      (vehicleRes.data?.[0]?.verification_status as string | undefined) ??
      null,
  };
}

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
          limit: (n: number) => PromiseLike<{
            data: Record<string, unknown>[] | null;
            error: unknown;
          }>;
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

"use client";

import Link from "next/link";
import { ArrowRight, Plus, Search, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { getDb, type Trip } from "@/lib/backend";
import MainButton from "@/components/MainButton";
import { useUserRole } from "@/lib/useUserRole";

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

function formatDeparture(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "الموعد هيتأكد قريب";
  }

  return new Intl.DateTimeFormat("ar-EG", {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function seatsLabel(seats: number): string {
  if (seats <= 0) {
    return "مفيش مقاعد فاضية";
  }
  if (seats === 1) {
    return "مقعد واحد فاضي";
  }
  if (seats === 2) {
    return "مقعدين فاضيين";
  }
  return `${numberFormatter.format(seats)} مقاعد فاضية`;
}

export default function HomeClient({ browse }: { browse: boolean }) {
  const { role, profile } = useUserRole();
  // Taha (2026-12-10): the home page must be SIMPLE — a greeting, his
  // question, and two big buttons. The whole browse surface (search,
  // zones, filters, trips list, driver dashboard) lives one tap away
  // behind «دوّر على رحلة» at /home?browse=1. `browse` arrives as a prop
  // from the server page so the hub is in the first HTML — with
  // useSearchParams + Suspense fallback={null} the buttons only appeared
  // after hydration («اول ما بخش الزراير مبتظهرش»).
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadTrips() {
      if (reloadKey === 0) setLoading(true);
      setError(null);

      const db = getDb();

      if (!db) {
        if (active) {
          setPreviewMode(true);
          setTrips([]);
          setLoading(false);
        }
        return;
      }

      try {
        // Trips and the blocked-ids lookup are independent — run them in
        // parallel (they used to be sequential, which stacked two network
        // round trips before the list could render).
        const tripsQuery = db
          .from("trips")
          .select(
            "id,creator_id,trip_mode,status,departure_window_start,departure_window_end,seats_available,price_per_seat_egp,destination_label",
          )
          .eq("status", "matching")
          // Round 17: hide trips that can't take riders any more (full) or
          // whose departure window already ended — they used to render with
          // a "شوف تفاصيل الرحلة" button leading to a dead end.
          .gt("seats_available", 0)
          .gte("departure_window_end", new Date().toISOString())
          .order("departure_window_start", { ascending: true })
          // Overfetch because client-side block filtering may drop some rows.
          .limit(20);

        const blockedQuery = profile?.user_id
          ? db.rpc("list_blocked_user_ids")
          : Promise.resolve({ data: null, error: null });

        const [{ data, error: queryError }, blockedResult] = await Promise.all([
          tripsQuery,
          blockedQuery,
        ]);

        if (!active) {
          return;
        }

        if (queryError) {
          throw new Error(queryError.message);
        }

        const loadedTrips = Array.isArray(data)
          ? (data as unknown as Trip[])
          : [];
        const blockedUserIds = new Set<string>();

        if (profile?.user_id) {
          // Block lookup is best effort so it can never break the home list.
          try {
            const blockedData = blockedResult?.data;
            const blockedError = blockedResult?.error;

            if (!blockedError) {
              const rows = (blockedData ?? []) as unknown as Array<{
                user_id?: string;
              }>;

              for (const row of rows) {
                if (row.user_id) {
                  blockedUserIds.add(row.user_id);
                }
              }
            } else {
              // Pre-deploy fallback: this only returns blocks created by me.
              const { data: myBlocksData, error: myBlocksError } =
                await db.rpc("list_my_blocks");

              if (!myBlocksError) {
                const rows = (myBlocksData ?? []) as unknown as Array<{
                  blocked_id?: string;
                }>;

                for (const row of rows) {
                  if (row.blocked_id) {
                    blockedUserIds.add(row.blocked_id);
                  }
                }
              }
            }
          } catch {
            // If both lookups are unavailable, show all trips.
            blockedUserIds.clear();
          }
        }

        if (!active) {
          return;
        }

        // R18: /home used to show blocked creators' trips although matching and
        // booking exclude blocks both ways; mirror that for the browse list.
        const filtered = loadedTrips.filter(
          (trip) => !blockedUserIds.has(trip.creator_id),
        );
        setTrips(filtered);
      } catch {
        if (active) {
          setError("مش قادرين نحمّل الرحلات دلوقتي. اتأكد من النت وجرّب تاني.");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadTrips();

    return () => {
      active = false;
    };
  }, [reloadKey, profile?.user_id]);

  // Sonar sweep (Taha, 2026-12-10): the search page keeps looking — new
  // trips pop onto the radar without a manual refresh.
  useEffect(() => {
    if (!browse) return;
    const timer = window.setInterval(
      () => setReloadKey((value) => value + 1),
      20000,
    );
    return () => window.clearInterval(timer);
  }, [browse]);

  const visibleTrips = trips.slice(0, 10);

  return (
    <div className="space-y-5 px-4 pb-28 pt-6 md:pb-8">
      {browse ? (
        <section className="flex items-center justify-between">
          <Link
            href="/home"
            className="tap inline-flex items-center gap-1.5 text-sm font-bold text-[#FFB03A]"
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
            رجوع
          </Link>
          {/* Taha (2026-12-10): create stays small, up top beside back. */}
          <Link
            href={
              role === "driver_verified"
                ? "/commute/new?mode=drive"
                : "/commute/new"
            }
            className="tap inline-flex items-center gap-1 rounded-full bg-[#FF9605] px-3.5 py-1.5 text-[13px] font-black text-[#171717] shadow-sm transition hover:bg-[#F08C00] active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
            إنشاء رحلة
          </Link>
        </section>
      ) : (
        <section className="pt-4">
          <p className="text-base font-bold text-[#FFB03A]">
            أهلاً {profile?.full_name ? profile.full_name.split(" ")[0] : "بيك"}،
          </p>
          <h1 className="mt-1 text-[26px] font-black leading-snug text-[#F2F6F7]">
            خلصت يومك في الجامعة؟
          </h1>
          <div className="mt-6 space-y-3">
            <Link
              href="/home?browse=1"
              className="tap flex w-full items-center justify-center gap-2 rounded-2xl bg-[#FF9605] px-5 py-4 text-lg font-black text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00] active:scale-[0.99]"
            >
              <Search className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
              دوّر على رحلة
            </Link>
            <Link
              href={
                role === "driver_verified"
                  ? "/commute/new?mode=drive"
                  : "/commute/new"
              }
              className="tap flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-[#FF9605] bg-[rgba(255,150,5,0.08)] px-5 py-4 text-lg font-black text-[#FFB03A] transition hover:bg-[rgba(255,150,5,0.14)] active:scale-[0.99]"
            >
              <Plus className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
              إنشاء رحلة
            </Link>
          </div>
        </section>
      )}

      {/* Round 21: signed-in students who are not verified yet saw an
          empty home list (the trips policy required verified status) with
          no explanation. The policy now lets them read open trips like
          guests; this banner names the blocker and points at the profile. */}
      {!browse &&
      role !== "guest" &&
      role !== "loading" &&
      profile?.student_status &&
      profile.student_status !== "verified" ? (
        <section className="fs-card fs-pop-in rounded-[16px] border border-sky-200 bg-sky-50 p-5 text-sky-950">
          <p className="font-extrabold">
            {profile.student_status === "pending_review"
              ? "توثيق كارنيهك قيد المراجعة"
              : "كمّل توثيق حسابك"}
          </p>
          <p className="mt-1 text-sm leading-6">
            {profile.student_status === "pending_review"
              ? "تقدر تشوف الرحلات المفتوحة، والحجز بيكمل أول ما التوثيق يخلص."
              : "ارفع كارنيه الجامعة من ملفك الشخصي عشان تتوثق وتقدر تحجز مشاويرك."}
          </p>
          <Link
            href="/profile"
            className="mt-2 inline-block text-sm font-bold text-sky-700 underline underline-offset-4"
          >
            افتح ملفك الشخصي
          </Link>
        </section>
      ) : null}

      {!browse && role === "driver_pending" ? (
        <section className="fs-pop-in rounded-[16px] border border-amber-200 bg-amber-50 p-5 text-amber-900">
          <p className="font-extrabold">طلبك كسائق قيد المراجعة</p>
          <p className="mt-1 text-sm leading-6">
            أول ما يتوافق عليه هتتفتح لك لوحة السائق هنا على طول.
          </p>
        </section>
      ) : null}
      {browse ? (
        <section
          aria-label="سونار الرحلات المتاحة"
          className="flex flex-col items-center pt-2"
        >
          {/* Taha (2026-12-10): «زي الابلكيشنز شير ات لما يدور على أجهزة…
              وتكون فاضية من كل ده وفيها زي سونار والرحلات المتاحة» — the
              search page is an empty sonar screen: rings pulse out from
              the logo and available trips pop in around it like
              discovered devices. No search box, no zone pills, no filter
              chips, no cards list. */}
          <div className="fs-radar" role="img" aria-label="رادار بيدوّر على رحلات">
            <span className="fs-radar-ring fs-radar-ring-1" aria-hidden="true" />
            <span className="fs-radar-ring fs-radar-ring-2" aria-hidden="true" />
            <span className="fs-radar-ring fs-radar-ring-3" aria-hidden="true" />
            <span className="fs-radar-ping" aria-hidden="true" />
            <span
              className="fs-radar-ping"
              style={{ animationDelay: "1.1s" }}
              aria-hidden="true"
            />
            <span
              className="fs-radar-ping"
              style={{ animationDelay: "2.2s" }}
              aria-hidden="true"
            />
            <span className="fs-radar-sweep" aria-hidden="true" />
            <span className="fs-radar-centre" aria-hidden="true">
              <MainButton className="h-[86px] w-[86px]" />
            </span>

            {!loading &&
              visibleTrips.map((trip, index) => {
                // Golden-angle scatter so bubbles spread evenly and never
                // stack on one ring, whatever the count.
                const angle = ((index * 137.5 + 24) * Math.PI) / 180;
                const radius = index % 2 === 0 ? 0.8 : 0.58;
                const left = 50 + Math.cos(angle) * radius * 50;
                const top = 50 + Math.sin(angle) * radius * 50;
                const isDriverTrip = trip.trip_mode === "driver_carpool";
                return (
                  <Link
                    key={trip.id}
                    href={`/trips/${trip.id}/lobby`}
                    className="fs-radar-bubble tap"
                    style={{
                      left: `${left}%`,
                      top: `${top}%`,
                      animationDelay: `${index * 140}ms`,
                    }}
                    aria-label={`${trip.destination_label ?? "رحلة"} — ${seatsLabel(trip.seats_available)} — ${formatDeparture(trip.departure_window_start)}`}
                  >
                    <span className="block max-w-[118px] truncate text-[12px] font-black leading-4 text-[#F2F6F7]">
                      {trip.destination_label ?? "مشوار من الجامعة"}
                    </span>
                    <span className="mt-0.5 flex items-center justify-center gap-1 text-[10px] font-bold leading-3 text-[#9BAEB3]">
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {seatsLabel(trip.seats_available)}
                      {isDriverTrip && trip.price_per_seat_egp
                        ? ` · ${numberFormatter.format(trip.price_per_seat_egp)} ج.م`
                        : ""}
                    </span>
                    <span
                      className={`mt-1 inline-block rounded-full px-2 py-px text-[9px] font-black ${
                        isDriverTrip
                          ? "bg-[rgba(255,150,5,0.18)] text-[#FFB03A]"
                          : "bg-[rgba(52,211,153,0.16)] text-[#34D399]"
                      }`}
                    >
                      {isDriverTrip ? "رحلة سائق" : "غرفة تجمع"}
                    </span>
                  </Link>
                );
              })}
          </div>

          <div aria-live="polite" className="mt-5 text-center">
            {error ? (
              <>
                <p className="text-sm font-bold text-[#F87171]">{error}</p>
                <button
                  type="button"
                  onClick={() => setReloadKey((value) => value + 1)}
                  className="tap mt-3 rounded-full bg-[#FF9605] px-5 py-2 text-sm font-black text-[#171717]"
                >
                  جرّب تاني
                </button>
              </>
            ) : loading ? (
              <p className="text-[15px] font-black text-[#F2F6F7]">
                بندوّر على رحلات طالعة دلوقتي…
              </p>
            ) : visibleTrips.length === 0 ? (
              <>
                <p className="text-[15px] font-black text-[#F2F6F7]">
                  لسه مفيش رحلات طالعة
                </p>
                <p className="mx-auto mt-1 max-w-[300px] text-[13px] leading-6 text-[#9BAEB3]">
                  السونار شغال وبيدوّر — أول ما رحلة تطلع هتظهر هنا على طول.
                </p>
              </>
            ) : (
              <p className="text-[15px] font-black text-[#F2F6F7]">
                لقينا {numberFormatter.format(visibleTrips.length)}{" "}
                {visibleTrips.length === 1 ? "رحلة" : "رحلات"} — دوس على أي
                واحدة وادخل الجروب
              </p>
            )}
            {previewMode ? (
              <p className="mt-2 text-xs font-bold text-[#FFB03A]">
                وضع المعاينة — الرحلات الحقيقية هتظهر هنا أول ما الباك إند
                يتظبط.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

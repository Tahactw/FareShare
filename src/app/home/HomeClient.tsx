"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Car, Plus, Search, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getDb, type Trip } from "@/lib/backend";
import LottiePlayer from "@/components/LottiePlayer";
import { useUserRole } from "@/lib/useUserRole";

type Mode = "ride" | "drive";

const DESTINATIONS = [
  "مدينة نصر",
  "الكوربة ومصر الجديدة",
  "التجمع الخامس",
  "المعادي",
  "الدقي والزمالك",
  "الرحاب ومدينتي",
  "العبور",
] as const;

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

function normalizeArabic(value: string): string {
  return value
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .trim();
}

export default function HomeClient({ browse }: { browse: boolean }) {
  const [mode, setMode] = useState<Mode>("ride");
  const { role, profile } = useUserRole();
  const router = useRouter();
  // Taha (2026-12-10): the home page must be SIMPLE — a greeting, his
  // question, and two big buttons. The whole browse surface (search,
  // zones, filters, trips list, driver dashboard) lives one tap away
  // behind «دوّر على رحلة» at /home?browse=1. `browse` arrives as a prop
  // from the server page so the hub is in the first HTML — with
  // useSearchParams + Suspense fallback={null} the buttons only appeared
  // after hydration («اول ما بخش الزراير مبتظهرش»).
  const [myTrips, setMyTrips] = useState<Trip[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [destinationQuery, setDestinationQuery] = useState("");
  const [filter, setFilter] = useState<
    "all" | "rider_split" | "driver_carpool"
  >("all");
  // Round 19: useUserRole re-loads on every window focus and hands out a
  // NEW profile object each time, which re-ran this effect and forced the
  // mode back to "drive" — yanking a verified driver who had chosen
  // "ride" every time they returned to the tab. Apply the drive default
  // only once per driver_verified spell; a later promotion re-applies it.
  const driverModeAppliedRef = useRef(false);

  useEffect(() => {
    let active = true;

    async function loadTrips() {
      setLoading(true);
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

  useEffect(() => {
    let active = true;

    async function loadMyTrips() {
      const db = getDb();

      if (!db || role !== "driver_verified" || !profile?.user_id) {
        // Not a verified driver right now: allow the drive default to
        // apply again if the role later becomes driver_verified.
        driverModeAppliedRef.current = false;
        return;
      }

      if (!driverModeAppliedRef.current) {
        driverModeAppliedRef.current = true;
        setMode("drive");
      }

      try {
        const mine = await db
          .from("trips")
          .select(
            "id,trip_mode,status,departure_window_start,departure_window_end,seats_available,price_per_seat_egp,destination_label",
          )
          .eq("creator_id", profile.user_id)
          .in("status", ["matching", "locked", "boarding", "in_progress"])
          .order("departure_window_start", { ascending: true })
          .limit(5);

        if (active && !mine.error) {
          // Round 20: same window-end rule as the public list (R17) and
          // trips/mine (R19) — a matching/locked trip whose window ended
          // is not "معروضة" any more. Boarding/in_progress trips stay:
          // they are live and still need follow-up.
          const rows = (
            Array.isArray(mine.data) ? (mine.data as unknown as Trip[]) : []
          ).filter((trip) => {
            const windowEnded =
              !!trip.departure_window_end &&
              new Date(trip.departure_window_end).getTime() < Date.now();
            return !(
              windowEnded &&
              (trip.status === "matching" || trip.status === "locked")
            );
          });
          setMyTrips(rows);
        }
      } catch {
        // Driver extras are best-effort; the student home must still render.
      }
    }

    void loadMyTrips();

    return () => {
      active = false;
    };
  }, [role, profile]);

  const normalizedQuery = normalizeArabic(destinationQuery);
  const matchingDestinations = DESTINATIONS.filter((destination) =>
    normalizeArabic(destination).includes(normalizedQuery),
  );
  const destinationHref = (destination: string) =>
    `/commute/new?dest=${encodeURIComponent(destination)}${mode === "drive" ? "&mode=drive" : ""}`;
  const visibleTrips = trips.filter((trip) => filter === "all" || trip.trip_mode === filter).slice(0, 10);

  return (
    <div className="space-y-5 px-4 pb-28 pt-6 md:pb-8">
      {browse ? (
        <section>
          <Link
            href="/home"
            className="tap inline-flex items-center gap-1.5 text-sm font-bold text-[#FFB03A]"
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
            رجوع
          </Link>
          <h1 className="mt-2 text-[22px] font-black text-[#F2F6F7]">
            دوّر على رحلة
          </h1>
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

      {browse && role === "driver_verified" ? (
        <section
          className="fs-pop-in rounded-[16px] p-5 text-white shadow-lg shadow-blue-600/20"
          style={{ background: "var(--fs-brand-grad)" }}
          aria-labelledby="driver-dash-title"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 id="driver-dash-title" className="text-lg font-black">
              لوحة السائق
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-3 py-1 text-xs font-bold">
              <ShieldCheck className="h-3.5 w-3.5" />
              سائق موثّق
            </span>
          </div>
          <p className="mt-2 text-sm leading-6 text-blue-50">
            {myTrips.length > 0
              ? `عندك ${numberFormatter.format(myTrips.length)} رحلة معروضة دلوقتي. تابع الحجوزات من اللوبي.`
              : "معندكش رحلات معروضة دلوقتي — اعرض أول رحلة وابدأ استقبال ركاب."}
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Link
              href="/commute/new?mode=drive"
              className="tap inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-2.5 text-sm font-extrabold text-[#FFB03A]"
            >
              <Plus className="h-4 w-4" />
              اعرض مشوار
            </Link>
            <Link
              href="/driver/vehicles"
              className="tap inline-flex items-center justify-center gap-1.5 rounded-xl bg-white/15 px-3 py-2.5 text-sm font-extrabold text-white"
            >
              <Car className="h-4 w-4" />
              عربياتي
            </Link>
            <Link
              href="/driver/earnings"
              className="tap inline-flex items-center justify-center gap-1.5 rounded-xl bg-white/15 px-3 py-2.5 text-sm font-extrabold text-white"
            >
              <Wallet className="h-4 w-4" />
              أرباحي
            </Link>
          </div>
        </section>
      ) : !browse && role === "driver_pending" ? (
        <section className="fs-pop-in rounded-[16px] border border-amber-200 bg-amber-50 p-5 text-amber-900">
          <p className="font-extrabold">طلبك كسائق قيد المراجعة</p>
          <p className="mt-1 text-sm leading-6">
            أول ما يتوافق عليه هتتفتح لك لوحة السائق هنا على طول.
          </p>
        </section>
      ) : null}

      {browse && role === "driver_verified" && myTrips.length > 0 ? (
        <section aria-labelledby="my-trips-title">
          <h2 id="my-trips-title" className="text-xl font-black">
            رحلاتي المعروضة
          </h2>
          <div className="mt-4 space-y-3">
            {myTrips.map((trip) => (
              <article key={trip.id} className="fs-card rounded-[16px] p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-extrabold leading-6 text-slate-950">
                      {trip.destination_label ?? "مشوار من الجامعة"}
                    </h3>
                    <p className="mt-1 text-xs leading-5 text-slate-500">
                      من نقطة تجمّع الجامعة
                    </p>
                    {trip.trip_mode === "rider_split" ? (
                      <span className="fs-badge-verified mt-2 inline-block px-2.5 py-1 text-[11px]">
                        مجموعة تقاسم — غرفة تجمّع
                      </span>
                    ) : (
                      <span className="mt-2 inline-block rounded-full bg-[rgba(255,150,5,0.14)] px-2.5 py-1 text-[11px] font-bold text-[#FFB03A]">
                        رحلة سائق
                      </span>
                    )}
                  </div>
                  {trip.trip_mode === "rider_split" ? null : (
                    <span className="fs-price shrink-0 whitespace-nowrap">
                      {numberFormatter.format(trip.price_per_seat_egp ?? 0)} ج.م
                      <span className="block text-[10px] font-semibold">للمقعد</span>
                    </span>
                  )}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
                  <span className="rounded-full bg-[var(--fs-surface-alt)] px-3 py-1.5">
                    {formatDeparture(trip.departure_window_start)}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-emerald-700">
                    {seatsLabel(trip.seats_available)}
                  </span>
                </div>
                <Link
                  href={`/trips/${trip.id}/lobby`}
                  className="tap mt-4 flex w-full items-center justify-center rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm font-extrabold text-sky-700 transition hover:bg-sky-100"
                >
                  افتح لوبي الرحلة
                </Link>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {browse && role === "driver_verified" ? (
        <div
          className="grid grid-cols-2 rounded-2xl bg-[var(--fs-surface-alt)] p-1"
          role="group"
          aria-label="نوع المشوار"
        >
          <button
            type="button"
            aria-pressed={mode === "ride"}
            onClick={() => setMode("ride")}
            className={`tap relative rounded-xl px-2 text-sm font-extrabold transition-colors ${
              mode === "ride" ? "text-[#FFB03A]" : "text-slate-600"
            }`}
          >
            {mode === "ride" ? (
              <motion.span
                layoutId="homeModeThumb"
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
                className="absolute inset-0 rounded-xl bg-white shadow-sm"
              />
            ) : null}
            <span className="relative">أركب وأقسّم</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === "drive"}
            onClick={() => setMode("drive")}
            className={`tap relative rounded-xl px-2 text-sm font-extrabold transition-colors ${
              mode === "drive" ? "text-[#FFB03A]" : "text-slate-600"
            }`}
          >
            {mode === "drive" ? (
              <motion.span
                layoutId="homeModeThumb"
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
                className="absolute inset-0 rounded-xl bg-white shadow-sm"
              />
            ) : null}
            <span className="relative">أسوق وأكسب</span>
          </button>
        </div>
      ) : null}

      {browse ? (
        <>
      <section>
        <div className="fs-search-input">
          <Search
            className="h-5 w-5 shrink-0 text-[#FFB03A]"
            strokeWidth={2}
            aria-hidden="true"
          />
          <input
            type="text"
            value={destinationQuery}
            onChange={(event) => setDestinationQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                const firstDestination = matchingDestinations[0];

                if (firstDestination) {
                  router.push(destinationHref(firstDestination));
                }
              }
            }}
            aria-label="ابحث عن منطقتك"
            placeholder="رايح فين بعد الجامعة؟"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-[#F2F6F7] outline-none placeholder:text-[#7E939A]"
          />
        </div>
        <div className="mt-3 flex flex-nowrap gap-2 overflow-x-auto pb-1 [mask-image:linear-gradient(to_left,transparent,black_24px,black_calc(100%-24px),transparent)]">
          {matchingDestinations.map((destination) => (
            <Link
              key={destination}
              // Round 17: keep the driver's mode — a driver tapping a zone
              // used to land on the ride form instead of the offer form.
              href={destinationHref(destination)}
              className="fs-chip inline-flex h-9 shrink-0 items-center whitespace-nowrap px-4 py-2 text-[13px]"
            >
              {destination}
            </Link>
          ))}
        </div>
        {matchingDestinations.length === 0 ? (
          <Link
            href={mode === "drive" ? "/commute/new?mode=drive" : "/commute/new"}
            className="mt-2 inline-block text-xs font-bold text-[#FFB03A] underline underline-offset-4"
          >
            مش لاقي منطقتك؟ اطلب مشوار
          </Link>
        ) : null}
      </section>

      {/* SLOT — DepartureRoomsCard (Dash PR #10) drops in here on rebase. Do NOT call list_open_rooms() from this page (guests get 42501). */}

      <section aria-labelledby="live-trips-title">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 id="live-trips-title" className="text-xl font-black">
              رحلات طالعة دلوقتي
            </h2>
            <p className="mt-1 text-xs text-slate-500">الأقرب في المعاد هيطلع الأول</p>
          </div>
          <Link
            href="/commute/new"
            className="tap inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#FF9605] px-4 py-2.5 text-sm font-bold text-[#171717] shadow-sm transition hover:bg-[#F08C00] active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
            مشوار جديد
          </Link>
        </div>

        <div className="mb-4 flex gap-2">
          <button
            type="button"
            aria-pressed={filter === "all"}
            onClick={() => setFilter("all")}
            className={`tap inline-flex items-center px-4 py-2 text-[13px] fs-chip${filter === "all" ? " fs-chip-active" : ""}`}
          >
            الكل
          </button>
          <button
            type="button"
            aria-pressed={filter === "rider_split"}
            onClick={() => setFilter("rider_split")}
            className={`tap inline-flex items-center px-4 py-2 text-[13px] fs-chip${filter === "rider_split" ? " fs-chip-active" : ""}`}
          >
            تقاسم أوبر
          </button>
          <button
            type="button"
            aria-pressed={filter === "driver_carpool"}
            onClick={() => setFilter("driver_carpool")}
            className={`tap inline-flex items-center px-4 py-2 text-[13px] fs-chip${filter === "driver_carpool" ? " fs-chip-active" : ""}`}
          >
            سائق موثّق
          </button>
        </div>

        {previewMode ? (
          <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
            إنت في <strong>وضع المعاينة</strong>. الرحلات الحقيقية هتظهر هنا أول ما
            الباك إند يتظبط.
          </div>
        ) : null}

        <div aria-live="polite">
          {loading ? (
            <div className="space-y-3" aria-label="بنحمّل الرحلات">
              <p className="text-center text-sm font-semibold text-slate-500">
                جاري تحميل الرحلات…
              </p>
              {[0, 1, 2].map((item) => (
                <div
                  key={item}
                  className="animate-pulse rounded-[16px] border border-slate-200 bg-white p-5"
                >
                  <div className="h-5 w-2/3 rounded bg-slate-200" />
                  <div className="mt-4 h-4 w-1/2 rounded bg-slate-100" />
                  <div className="mt-5 flex justify-between">
                    <div className="h-8 w-24 rounded-xl bg-slate-100" />
                    <div className="h-8 w-20 rounded-xl bg-slate-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {!loading && error ? (
            <div className="rounded-[16px] border border-red-100 bg-white p-6 text-center">
              <p className="mt-3 text-sm leading-7 text-red-700">{error}</p>
              <button
                type="button"
                onClick={() => setReloadKey((value) => value + 1)}
                className="tap mt-4 rounded-2xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white"
              >
                جرّب تاني
              </button>
            </div>
          ) : null}

          {!loading && !error && visibleTrips.length === 0 ? (
            <div className="rounded-[16px] border border-dashed border-slate-300 bg-white p-7 text-center">
              <div className="mx-auto w-fit rounded-[20px] bg-[#3B5259] px-5 py-3">
                <LottiePlayer src="/lottie/group.lottie" className="h-28 w-28" />
              </div>
              <h3 className="mt-3 font-extrabold">لسه مفيش رحلات مناسبة</h3>
              <p className="mt-2 text-sm leading-7 text-slate-500">
                {mode === "ride"
                  ? "اختار منطقتك وسيب طلبك. أول ما رحلة على خطك تبقى متاحة، هتلاقيها ظاهرة هنا."
                  : "لسه مفيش طلبات ركاب على خطك. أنشئ رحلتك واعرض الكراسي الفاضية، وأول ما طالب يحجز هتوصلك هنا."}
              </p>
              <div className="mt-4 flex flex-col justify-center gap-2 sm:flex-row">
                <Link
                  href="/commute/new"
                  className="tap rounded-xl bg-[#FF9605] px-5 py-2.5 text-sm font-bold text-[#171717]"
                >
                  أضف طلب رحلة
                </Link>
                {role === "driver_verified" ? (
                  <Link
                    href="/commute/new?mode=drive"
                    className="tap rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700"
                  >
                    أنشئ رحلة كسائق
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}

          {!loading && !error && visibleTrips.length > 0 ? (
            <div className="space-y-3">
              {visibleTrips.map((trip) => (
                <article key={trip.id} className="fs-card rounded-[16px] p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-extrabold leading-6 text-slate-950">
                        {trip.destination_label ?? "مشوار لجامعة هليوبوليس"}
                      </h3>
                      <p className="mt-1 text-xs leading-5 text-slate-500">
                        من نقطة تجمّع الجامعة
                      </p>
                      {trip.trip_mode === "rider_split" ? (
                        <span className="fs-badge-verified mt-2 inline-block px-2.5 py-1 text-[11px]">
                          مجموعة تقاسم — غرفة تجمّع
                        </span>
                      ) : (
                        <span className="mt-2 inline-block rounded-full bg-[rgba(255,150,5,0.14)] px-2.5 py-1 text-[11px] font-bold text-[#FFB03A]">
                          رحلة سائق
                        </span>
                      )}
                    </div>
                    {trip.trip_mode === "rider_split" ? null : (
                      <span className="fs-price shrink-0 whitespace-nowrap">
                        {numberFormatter.format(trip.price_per_seat_egp ?? 0)} ج.م
                        <span className="block text-[10px] font-semibold">للمقعد</span>
                      </span>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
                    <span className="rounded-full bg-[var(--fs-surface-alt)] px-3 py-1.5">
                      {formatDeparture(trip.departure_window_start)}
                    </span>
                    <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-emerald-700">
                      {seatsLabel(trip.seats_available)}
                    </span>
                  </div>

                  <Link
                    href={`/trips/${trip.id}/lobby`}
                    className="tap mt-4 flex w-full items-center justify-center rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm font-extrabold text-sky-700 transition hover:bg-sky-100"
                  >
                    شوف تفاصيل الرحلة
                  </Link>
                </article>
              ))}
            </div>
          ) : null}
        </div>
      </section>
        </>
      ) : null}
    </div>
  );
}

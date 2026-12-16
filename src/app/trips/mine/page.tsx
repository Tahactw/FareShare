"use client";

import { Car, Route } from "lucide-react";


import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getDb, getLiveSessionUserId, TRIP_PUBLIC_COLUMNS } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";

type TripRow = {
  id: string;
  creator_id?: string | null;
  created_by?: string | null;
  destination_label?: string | null;
  origin_label?: string | null;
  status?: string | null;
  departure_window_start?: string | null;
  departure_window_end?: string | null;
  share_token?: string | null;
  created_at?: string | null;
  trip_mode?: string | null;
  seats_available?: number | null;
  price_per_seat_egp?: number | null;
};

type StatusMeta = {
  label: string;
  className: string;
};

const chipBase =
  "inline-flex items-center rounded-full px-3 py-1 text-xs font-bold";

function tripStatusMeta(status?: string | null): StatusMeta {
  switch (status) {
    // "open" is not a real trips.status value — it exists only for the preview fixture below (createPreviewTrips).
    case "open":
      return {
        label: "مفتوحة",
        className: `${chipBase} bg-blue-50 text-[#FFB03A]`,
      };
    // Round 16: "matching" is the default status of every new trip and
    // "boarding" is a real CHECK value — both used to fall through to the
    // default branch and show the raw English status string.
    case "matching":
      return {
        label: "لسه بنتجمّع",
        className: `${chipBase} bg-emerald-50 text-[#047857]`,
      };
    case "boarding":
      return {
        label: "التجمع بدأ",
        className: `${chipBase} bg-blue-50 text-[#FFB03A]`,
      };
    case "locked":
      return {
        label: "اتأكدت",
        className: `${chipBase} bg-violet-50 text-[#8B5CF6]`,
      };
    case "in_progress":
      return {
        label: "جارية دلوقتي",
        className: `${chipBase} bg-blue-50 text-[#FFB03A]`,
      };
    case "completed":
      return {
        label: "خلصت",
        className: `${chipBase} bg-green-50 text-[#16A34A]`,
      };
    case "cancelled":
      return {
        label: "اتلغت",
        className: `${chipBase} bg-red-50 text-[#F87171]`,
      };
    default:
      return {
        label: status ?? "حالة غير معروفة",
        className: `${chipBase} bg-gray-100 text-[#9BAEB3]`,
      };
  }
}

function formatDateTime(value?: string | null) {
  if (!value) return "الميعاد لسه متحددش";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "الميعاد لسه متحددش";

  return new Intl.DateTimeFormat("ar-EG", {
    weekday: "long",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("ar-EG", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function sortValue(trip: TripRow) {
  const value = trip.departure_window_start ?? trip.created_at;
  if (!value) return 0;

  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function createPreviewTrips(userId: string): TripRow[] {
  const now = Date.now();

  return [
    {
      id: "preview-created-trip",
      creator_id: userId,
      origin_label: "جامعة هليوبوليس - البوابة الرئيسية",
      destination_label: "مدينة نصر",
      status: "open",
      departure_window_start: new Date(now + 60 * 60 * 1000).toISOString(),
      departure_window_end: new Date(now + 90 * 60 * 1000).toISOString(),
      share_token: "preview-share-token",
    },
    {
      id: "preview-joined-trip",
      creator_id: "another-driver",
      origin_label: "جامعة هليوبوليس - مبنى الهندسة",
      destination_label: "مصر الجديدة",
      status: "completed",
      departure_window_start: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
      departure_window_end: new Date(
        now - 24 * 60 * 60 * 1000 + 30 * 60 * 1000,
      ).toISOString(),
    },
  ];
}

export default function MyTripsPage() {
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [trips, setTrips] = useState<TripRow[]>([]);
  const [isDriver, setIsDriver] = useState(false);
  const [roleFilter, setRoleFilter] = useState<"all" | "driver" | "rider">("all");
  const [timeFilter, setTimeFilter] = useState<"upcoming" | "past">("upcoming");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Identity epoch + load sequence (meetup #281 / vehicles #271
  // pattern): a silent refresh started before a cross-tab account
  // switch (or a foreground retry) must never commit the previous
  // identity's trips/isDriver over the new load.
  const identityEpochRef = useRef(0);
  const loadSeqRef = useRef(0);
  // Silent refresh must not start during a foreground load: it bumps
  // the load sequence, which would discard that load and strand the
  // loading skeleton (silent loads never clear it).
  const loadingRef = useRef(true);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);
  const userIdRef = useRef<string | null>(null);
  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  // Cross-tab sign-out / account switch: clear the previous account's
  // trips immediately, then reload under the live identity.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    setTrips([]);
    setUserId(null);
    setIsDriver(false);
    setPreview(false);
    setNeedsAuth(false);
    setLoadError(null);
    setLoading(true);
    setReloadKey((key) => key + 1);
  });

  const loadTrips = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    const epoch = identityEpochRef.current;
    const stale = () => seq !== loadSeqRef.current;
    // Silent (background) refresh: never flash the skeleton, clear
    // filters, or replace good data with an error/auth state on a
    // transient poll failure — the next tick retries.
    const silentBlocked = () =>
      silent && epoch !== identityEpochRef.current;
    if (silent && loadingRef.current) return;
    if (!silent) {
      setLoading(true);
      setLoadError(null);
      setNeedsAuth(false);
    }

    const db = getDb();
    // Round 17: session-strict id — expired sessions show the sign-in screen,
    // never a stale stored id; cleared localStorage still resolves via the session.
    const storedUserId = await getLiveSessionUserId();
    if (stale() || silentBlocked()) return;

    if (!db) {
      if (silent) return;
      const previewUserId = storedUserId ?? "preview-user";
      setPreview(true);
      setUserId(previewUserId);
      setTrips(createPreviewTrips(previewUserId));
      setLoading(false);
      return;
    }

    if (!storedUserId) {
      // A silent tick must not yank a loaded list into the sign-in
      // screen on a transient session read; identity invalidation
      // owns real sign-out.
      if (silent) return;
      setPreview(false);
      setNeedsAuth(true);
      setTrips([]);
      setLoading(false);
      return;
    }

    if (silent) {
      // Session identity drifted without an invalidation event:
      // never commit another account's list silently.
      if (userIdRef.current !== storedUserId) return;
    } else {
      setPreview(false);
      setUserId(storedUserId);
    }

    try {
      const profileResponse = await db
        .from("user_profiles")
        .select("driver_status")
        .eq("user_id", storedUserId)
        .maybeSingle();
      if (!stale() && !silentBlocked() && !profileResponse.error) {
        const ds = (
          profileResponse.data as { driver_status?: string | null } | null
        )?.driver_status;
        setIsDriver(ds === "verified");
      }
    } catch {
      // Tabs are an enhancement; the list itself must still load.
    }

    try {
      const participationResponse = await db
        .from("trip_participants")
        .select("trip_id")
        .eq("user_id", storedUserId)
        // Round 20: a trip the rider left (status 'cancelled') is no
        // longer theirs — it used to stay listed as a joined trip.
        .neq("status", "cancelled")
        // Cap history at the latest 200 joins: the one-active-trip rule
        // means an upcoming joined trip can never be buried under 200
        // later joins (joining another trip requires leaving/completing
        // it first), so only old past history truncates.
        .order("created_at", { ascending: false })
        .limit(200);

      if (participationResponse.error) throw participationResponse.error;

      const participationRows = (participationResponse.data ??
        []) as unknown as Array<{ trip_id?: string | null }>;

      const participantTripIds = Array.from(
        new Set(
          participationRows
            .map((row) => row.trip_id)
            .filter(
              (tripId): tripId is string =>
                typeof tripId === "string" && tripId.length > 0,
            ),
        ),
      );

      let joinedTrips: TripRow[] = [];

      if (participantTripIds.length > 0) {
        const joinedResponse = await db
          .from("trips")
          .select(TRIP_PUBLIC_COLUMNS)
          .in("id", participantTripIds)
          // Future departures sort first in desc order, so the cap can
          // only drop the oldest past trips, never an upcoming one.
          .order("departure_window_start", { ascending: false })
          .limit(200);

        if (joinedResponse.error) throw joinedResponse.error;

        joinedTrips = (joinedResponse.data ?? []) as unknown as TripRow[];
      }

      const createdResponse = await db
        .from("trips")
        .select(TRIP_PUBLIC_COLUMNS)
        .eq("creator_id", storedUserId)
        .order("departure_window_start", { ascending: false })
        .limit(200);

      if (createdResponse.error) throw createdResponse.error;

      const createdTrips = (createdResponse.data ??
        []) as unknown as TripRow[];

      const tripsById = new Map<string, TripRow>();

      for (const trip of [...joinedTrips, ...createdTrips]) {
        if (trip.id) tripsById.set(trip.id, trip);
      }

      const mergedTrips = Array.from(tripsById.values()).sort(
        (first, second) => sortValue(second) - sortValue(first),
      );

      if (!stale() && !silentBlocked()) {
        setTrips(mergedTrips);
        if (silent) {
          // Full silent recovery: clear only a stale load error.
          // Never auto-switch timeFilter/roleFilter under the user.
          setLoadError(null);
        } else {
          const now = Date.now();
          const hasUpcoming = mergedTrips.some((trip) => {
            const windowEnded =
              !!trip.departure_window_end &&
              new Date(trip.departure_window_end).getTime() < now;
            return !(
              trip.status === "completed" ||
              trip.status === "cancelled" ||
              (windowEnded &&
                (trip.status === "matching" || trip.status === "locked"))
            );
          });
          if (!hasUpcoming && mergedTrips.length > 0) {
            setTimeFilter("past");
          }
        }
      }
    } catch {
      if (!stale() && !silent) {
        setLoadError("حصلت مشكلة وإحنا بنجيب رحلاتك. جرّب تاني.");
        setTrips([]);
      }
    } finally {
      if (!stale() && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips, reloadKey]);

  // Trip status/seats change from other devices (driver starts,
  // trip completes/cancels, a trip is joined/created/left elsewhere,
  // driver verification lands): without a refresh this list freezes
  // at mount-time state. Mirror meetup #281: visible-tab poll while
  // any trip is non-terminal (or the list is still empty, so a trip
  // created elsewhere appears), plus silent refresh on
  // focus/visibility return. Preview/needsAuth never poll — identity
  // invalidation owns sign-in changes. Keyed on primitives so a poll
  // commit (fresh trips array) does not reset the interval.
  const hasLiveTrip = trips.some(
    (trip) => trip.status !== "completed" && trip.status !== "cancelled",
  );
  const listEmpty = trips.length === 0;
  useEffect(() => {
    if (preview || needsAuth || loading) return;
    let refreshInFlight = false;
    const refreshSilently = () => {
      if (
        refreshInFlight ||
        loadingRef.current ||
        document.visibilityState !== "visible"
      ) {
        return;
      }
      refreshInFlight = true;
      void loadTrips(true).finally(() => {
        refreshInFlight = false;
      });
    };
    const intervalId =
      hasLiveTrip || listEmpty
        ? window.setInterval(refreshSilently, 15_000)
        : undefined;
    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") refreshSilently();
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      if (intervalId !== undefined) window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [preview, needsAuth, loading, hasLiveTrip, listEmpty, loadTrips]);

  const visibleTrips = trips.filter((trip) => {
    // Round 19: a trip stuck in matching/locked whose departure window
    // already ended is not "upcoming" — it used to sit in القادمة forever.
    // Boarding/in_progress trips stay upcoming even past the window end:
    // they are live and still need follow-up.
    const windowEnded =
      !!trip.departure_window_end &&
      new Date(trip.departure_window_end).getTime() < Date.now();
    const isPast =
      trip.status === "completed" ||
      trip.status === "cancelled" ||
      (windowEnded &&
        (trip.status === "matching" || trip.status === "locked"));
    if (timeFilter === "past" ? !isPast : isPast) return false;
    if (!isDriver || roleFilter === "all") return true;
    // "كسائق" means driving the trip: only a driver_carpool trip I created.
    // A rider_split room I created is a ride I organize as a rider, not a
    // trip I drive (its card says «غرفة تجمع»).
    const createdByMe = trip.creator_id === userId || trip.created_by === userId;
    const asDriver = createdByMe && trip.trip_mode === "driver_carpool";
    return roleFilter === "driver" ? asDriver : !asDriver;
  });

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#12181A] text-[15px] leading-relaxed text-[#F2F6F7]"
    >
      <div className="mx-auto max-w-[430px] px-4 py-6">
        <header className="mb-4">
          <Link
            href="/home"
            className="tap mb-4 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-extrabold text-[#FFB03A]"
          >
            <span aria-hidden="true">→</span>
            ارجع للرئيسية
          </Link>
          <h1 className="text-2xl font-extrabold">رحلاتي</h1>
          <p className="text-[#9BAEB3]">
            الرحلات اللي إنت عاملها أو مشارك فيها، كلها في مكان واحد.
          </p>
        </header>

        {preview && (
          <div className="mb-4 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-[#FFB03A]">
            <strong>وضع المعاينة:</strong> دي رحلات تجريبية عشان تشوف شكل
            الصفحة، ومش مرتبطة بحساب حقيقي.
          </div>
        )}

        {loading ? (
          <div className="animate-pulse space-y-4" aria-label="جاري تحميل الرحلات">
            <div className="h-48 rounded-2xl bg-white" />
            <div className="h-48 rounded-2xl bg-white" />
          </div>
        ) : needsAuth ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <Car className="mx-auto mb-4 h-12 w-12 text-slate-300" strokeWidth={1.5} />
            <h2 className="mb-2 text-xl font-extrabold">سجّل دخول الأول</h2>
            <p className="mb-4 text-[#9BAEB3]">
              عشان نقدر نعرض الرحلات المرتبطة بحسابك.
            </p>
            <Link
              href="/auth?mode=signin&redirect=/trips/mine"
              className="block min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
            >
              تسجيل الدخول
            </Link>
          </section>
        ) : loadError ? (
          <section className="rounded-2xl border border-red-100 bg-white p-4 text-center shadow-sm">
            <p className="mb-4 text-[#F87171]">{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadKey((current) => current + 1)}
              className="min-h-[48px] w-full rounded-xl border border-[#3B82F6] px-4 py-3 font-bold text-[#FFB03A] transition active:scale-[0.98]"
            >
              جرّب تاني
            </button>
          </section>
        ) : trips.length === 0 ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <Route className="mx-auto mb-4 h-12 w-12 text-slate-300" strokeWidth={1.5} />
            <h2 className="mb-2 text-xl font-extrabold">
              لسه مفيش رحلات عندك
            </h2>
            <p className="text-[#9BAEB3]">
              أول ما تعمل رحلة أو تنضم لرحلة مع صحابك، هتلاقيها هنا — واللي
              فاتت هتفضل موجودة في سجلّك.
            </p>
          </section>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-[#9BAEB3]">
              عندك {trips.length} رحلة مسجّلة
            </p>
            <div
              className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1.5"
              role="group"
              aria-label="تصفية الرحلات بالوقت"
            >
              {(
                [
                  { value: "upcoming", label: "القادمة" },
                  { value: "past", label: "السابقة" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  aria-pressed={timeFilter === tab.value}
                  onClick={() => setTimeFilter(tab.value)}
                  className={`min-h-11 rounded-xl px-2 py-2 text-sm font-bold transition ${
                    timeFilter === tab.value
                      ? "bg-[#FF9605] text-[#171717] shadow-sm"
                      : "text-slate-600 hover:bg-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {isDriver ? (
              <div
                className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-100 p-1.5"
                role="group"
                aria-label="تصفية الرحلات"
              >
                {(
                  [
                    { value: "all", label: "الكل" },
                    { value: "driver", label: "كسائق" },
                    { value: "rider", label: "كراكب" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    aria-pressed={roleFilter === tab.value}
                    onClick={() => setRoleFilter(tab.value)}
                    className={`min-h-11 rounded-xl px-2 py-2 text-sm font-bold transition ${
                      roleFilter === tab.value
                        ? "bg-[#FF9605] text-[#171717] shadow-sm"
                        : "text-slate-600 hover:bg-white"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            ) : null}

            {visibleTrips.length === 0 ? (
              <div className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
                <p className="text-[#9BAEB3]">
                  {isDriver && roleFilter !== "all"
                    ? "مفيش رحلات مطابقة للتصفية دي."
                    : timeFilter === "upcoming"
                      ? "مفيش رحلات قادمة عندك دلوقتي."
                      : "مفيش رحلات فاتت لسه."}
                </p>
              </div>
            ) : null}

            {visibleTrips.map((trip) => {
              const status = tripStatusMeta(trip.status);
              const isCreator =
                trip.creator_id === userId || trip.created_by === userId;
              const lobbyHref = `/trips/${encodeURIComponent(trip.id)}/lobby`;

              return (
                <article
                  key={trip.id}
                  className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"
                >
                  <div className="mb-4 flex flex-wrap items-center gap-2">
                    <span className={status.className}>{status.label}</span>
                    <span
                      className={`${chipBase} ${
                        isCreator
                          ? "bg-violet-50 text-[#8B5CF6]"
                          : "bg-gray-100 text-[#9BAEB3]"
                      }`}
                    >
                      {isCreator ? "إنت منشئ الرحلة" : "إنت مشارك"}
                    </span>
                    <span
                      className={`${chipBase} ${
                        trip.trip_mode === "driver_carpool"
                          ? "bg-blue-50 text-[#FFB03A]"
                          : "bg-emerald-50 text-[#047857]"
                      }`}
                    >
                      {trip.trip_mode === "driver_carpool"
                        ? "رحلة سائق"
                        : "غرفة تجمع"}
                    </span>
                  </div>

                  <h2 className="mb-2 text-lg font-extrabold">
                    {trip.destination_label ?? "وجهة الرحلة غير محددة"}
                  </h2>

                  <dl className="mb-4 space-y-2 text-[#9BAEB3]">
                    <div>
                      <dt className="inline font-bold text-[#F2F6F7]">من: </dt>
                      <dd className="inline">
                        {/* Round 16: trips has no origin_label column, so
                            this always showed "نقطة البداية مش محددة".
                            Every trip starts at the university. */}
                        {trip.origin_label ?? "جامعة هليوبوليس"}
                      </dd>
                    </div>
                    {(trip.status === "matching" ||
                      trip.status === "locked") &&
                    typeof trip.seats_available === "number" ? (
                      <div>
                        <dt className="inline font-bold text-[#F2F6F7]">
                          الأماكن:{" "}
                        </dt>
                        <dd className="inline">
                          {trip.seats_available > 0
                            ? `فاضل ${trip.seats_available} ${trip.seats_available === 1 ? "مكان" : "أماكن"}`
                            : "اكتملت"}
                          {trip.trip_mode === "driver_carpool" &&
                          trip.price_per_seat_egp
                            ? ` · المقعد بـ ${trip.price_per_seat_egp} ج.م`
                            : ""}
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt className="font-bold text-[#F2F6F7]">التحرك:</dt>
                      <dd>{formatDateTime(trip.departure_window_start)}</dd>
                      {trip.departure_window_end && (
                        <dd className="text-sm">
                          لحد {formatTime(trip.departure_window_end)}
                        </dd>
                      )}
                    </div>
                  </dl>

                  <div className="grid gap-2">
                    <Link
                      href={lobbyHref}
                      className="min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 text-center font-bold text-[#171717] transition active:scale-[0.98]"
                    >
                      افتح اللوبي
                    </Link>

                  </div>

                  <Link
                    href={`/safety?trip_id=${encodeURIComponent(trip.id)}`}
                    className="mt-3 block text-center text-sm font-bold text-slate-500 underline-offset-4 hover:underline"
                  >
                    بلّغ عن مشكلة في الرحلة دي
                  </Link>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}

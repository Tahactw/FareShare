"use client";

import { Car, Route } from "lucide-react";


import { useEffect, useState } from "react";
import Link from "next/link";
import { getDb, getLiveSessionUserId } from "@/lib/backend";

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
      origin_label: "مدينة نصر",
      destination_label: "الجامعة - البوابة الرئيسية",
      status: "open",
      departure_window_start: new Date(now + 60 * 60 * 1000).toISOString(),
      departure_window_end: new Date(now + 90 * 60 * 1000).toISOString(),
      share_token: "preview-share-token",
    },
    {
      id: "preview-joined-trip",
      creator_id: "another-driver",
      origin_label: "مصر الجديدة",
      destination_label: "الجامعة - مبنى الهندسة",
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
  const [cancelArmedId, setCancelArmedId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Creator cancel from رحلاتي (Taha, 2026-12-10).
  async function cancelOwnTrip(tripId: string, currentStatus: string) {
    const db = getDb();
    if (!db || cancellingId) return;
    setCancellingId(tripId);
    setCancelError(null);
    try {
      const { data, error } = await db
        .from("trips")
        .update({ status: "cancelled" })
        .eq("id", tripId)
        .eq("status", currentStatus)
        .select("id");
      if (error) throw error;
      // A zero-row update with no error means either the status changed since
      // load, or the session expired/account switched and RLS stopped matching.
      // Trip rows are never deleted in this flow, so re-read the row as an
      // oracle: no row means we lost access. Otherwise, its current status
      // tells us whether this cancel button is stale and should disappear
      // instead of offering a retry that cannot succeed.
      if (!data || data.length !== 1) {
        const oracleResult = await db
          .from("trips")
          .select("status")
          .eq("id", tripId);
        if (oracleResult.error) throw oracleResult.error;
        const oracleRows = oracleResult.data as Array<{
          status?: string | null;
        }> | null;
        if (!oracleRows || oracleRows.length === 0) {
          setCancelError(
            "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
          );
          setNeedsAuth(true);
          setCancelArmedId(null);
          return;
        }
        const oracleStatus = oracleRows[0]?.status ?? currentStatus;
        if (oracleStatus !== currentStatus) {
          setTrips((current) =>
            current.map((trip) =>
              trip.id === tripId ? { ...trip, status: oracleStatus } : trip,
            ),
          );
          setCancelError(
            "الإلغاء متحفظش. ممكن تكون الحالة اتغيرت، حدّث وحاول تاني.",
          );
          setCancelArmedId(null);
          return;
        }
        setCancelError("معرفناش نلغي الرحلة دلوقتي. جرّب تاني.");
        setCancelArmedId(null);
        return;
      }
      if (userId) {
        try {
          await db.from("trip_messages").insert({
            trip_id: tripId,
            sender_id: userId,
            message_type: "system",
            body: "صاحب الرحلة لغى الرحلة.",
          });
        } catch {
          // Announcement is a nicety; cancellation stands.
        }
      }
      setTrips((current) =>
        current.map((trip) =>
          trip.id === tripId ? { ...trip, status: "cancelled" } : trip,
        ),
      );
      setCancelArmedId(null);
    } catch {
      setCancelError("معرفناش نلغي الرحلة دلوقتي. جرّب تاني.");
    } finally {
      setCancellingId(null);
    }
  }

  useEffect(() => {
    let active = true;

    async function loadTrips() {
      setLoading(true);
      setLoadError(null);
      setNeedsAuth(false);

      const db = getDb();
      // Round 17: session-strict id — expired sessions show the sign-in screen,
      // never a stale stored id; cleared localStorage still resolves via the session.
      const storedUserId = await getLiveSessionUserId();

      if (!db) {
        if (!active) return;
        const previewUserId = storedUserId ?? "preview-user";
        setPreview(true);
        setUserId(previewUserId);
        setTrips(createPreviewTrips(previewUserId));
        setLoading(false);
        return;
      }

      if (!storedUserId) {
        if (!active) return;
        setPreview(false);
        setNeedsAuth(true);
        setTrips([]);
        setLoading(false);
        return;
      }

      setPreview(false);
      setUserId(storedUserId);

      try {
        const profileResponse = await db
          .from("user_profiles")
          .select("driver_status")
          .eq("user_id", storedUserId)
          .maybeSingle();
        if (active && !profileResponse.error) {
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
          .neq("status", "cancelled");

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
            .select("*")
            .in("id", participantTripIds);

          if (joinedResponse.error) throw joinedResponse.error;

          joinedTrips = (joinedResponse.data ?? []) as unknown as TripRow[];
        }

        const createdResponse = await db
          .from("trips")
          .select("*")
          .eq("creator_id", storedUserId);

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

        if (active) {
          setTrips(mergedTrips);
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
      } catch {
        if (active) {
          setLoadError("حصلت مشكلة وإحنا بنجيب رحلاتك. جرّب تاني.");
          setTrips([]);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadTrips();

    return () => {
      active = false;
    };
  }, [reloadKey]);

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
    const createdByMe = trip.creator_id === userId || trip.created_by === userId;
    return roleFilter === "driver" ? createdByMe : !createdByMe;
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
            className="mb-2 inline-block text-sm font-bold text-[#FFB03A]"
          >
            → الرئيسية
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
            {cancelError ? (
              <p role="alert" className="rounded-xl bg-[rgba(248,113,113,0.1)] px-3 py-2 text-center text-sm font-semibold text-[#FCA5A5]">
                {cancelError}
              </p>
            ) : null}

            <div
              className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1.5"
              role="group"
              aria-label="تصفية الرحلات بالوقت"
            >
              {(
                [
                  { value: "upcoming", label: "القادمة" },
                  { value: "past", label: "السابقة والملغاة" },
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
                  {timeFilter === "upcoming"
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

                  <div
                    className={`grid gap-2 ${
                      trip.share_token ? "sm:grid-cols-2" : ""
                    }`}
                  >
                    <Link
                      href={lobbyHref}
                      className="min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 text-center font-bold text-[#171717] transition active:scale-[0.98]"
                    >
                      افتح اللوبي
                    </Link>

                    {trip.share_token && (
                      <Link
                        href={`/trips/track/${encodeURIComponent(
                          trip.share_token,
                        )}`}
                        className="min-h-[48px] rounded-xl border border-[#3B82F6] px-4 py-3 text-center font-bold text-[#FFB03A] transition active:scale-[0.98]"
                      >
                        لينك المتابعة
                      </Link>
                    )}
                  </div>

                  {isCreator &&
                  (trip.status === "matching" || trip.status === "locked") ? (
                    <button
                      type="button"
                      disabled={cancellingId === trip.id}
                      onClick={() => {
                        if (cancelArmedId === trip.id) {
                          void cancelOwnTrip(trip.id, trip.status ?? "matching");
                        } else {
                          setCancelArmedId(trip.id);
                        }
                      }}
                      className="tap mt-3 block w-full text-center text-sm font-bold text-[#F87171] underline-offset-4 hover:underline disabled:opacity-60"
                    >
                      {cancellingId === trip.id
                        ? "بنلغي…"
                        : cancelArmedId === trip.id
                          ? "متأكد؟ دوس تاني للإلغاء"
                          : "إلغاء الرحلة"}
                    </button>
                  ) : null}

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

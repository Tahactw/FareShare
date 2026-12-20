"use client";

import { Car, Route } from "lucide-react";


import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getDb, getLiveSessionUserId, isBackendConfigured, TRIP_PUBLIC_COLUMNS } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import EmptyState from "@/components/EmptyState";
import {
  PullRefreshIndicator,
  RefreshBar,
  usePullToRefresh,
} from "@/components/PullToRefresh";
import ShareTripButton from "@/components/ShareTripButton";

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
  gender_policy?: string | null;
  price_per_seat_egp?: number | null;
};

type StatusMeta = {
  label: string;
  className: string;
};

const chipBase =
  "inline-flex items-center rounded-full px-3 py-1 text-[12px] font-bold tabular-nums";

function tripStatusMeta(status?: string | null): StatusMeta {
  switch (status) {
    // "open" is not a real trips.status value — it exists only for the preview fixture below (createPreviewTrips).
    case "open":
      return {
        label: "مفتوحة",
        className: `${chipBase} bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]`,
      };
    // Round 16: "matching" is the default status of every new trip and
    // "boarding" is a real CHECK value — both used to fall through to the
    // default branch and show the raw English status string.
    case "matching":
      return {
        label: "لسه بنتجمّع",
        className: `${chipBase} bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]`,
      };
    case "boarding":
      return {
        label: "التجمع بدأ",
        className: `${chipBase} bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]`,
      };
    case "locked":
      return {
        label: "التجمع اتأكد",
        className: `${chipBase} bg-[var(--fs-surface-2)] text-[var(--fs-text)]`,
      };
    case "in_progress":
      return {
        label: "جارية دلوقتي",
        className: `${chipBase} bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]`,
      };
    case "completed":
      return {
        label: "خلصت",
        className: `${chipBase} bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]`,
      };
    case "cancelled":
      return {
        label: "اتلغت",
        className: `${chipBase} bg-[var(--fs-danger-alert-bg)] text-[var(--fs-danger)]`,
      };
    default:
      return {
        label: "حالة غير معروفة",
        className: `${chipBase} bg-[var(--fs-surface-2)] text-[var(--fs-text-muted)]`,
      };
  }
}

function formatDateTime(value?: string | null) {
  if (!value) return "الميعاد لسه متحددش";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "الميعاد لسه متحددش";

  // Campus departure is a Cairo wall-clock time (see HomeClient).
  return new Intl.DateTimeFormat("ar-EG", {
    weekday: "long",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(date);
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("ar-EG", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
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
  // Gemini nav spec: a completed card's primary button stays orange
  // («حساب المشوار والتقييم») until cash is settled AND rated, then
  // goes neutral («ملخص المشوار»). Best-effort set of done trip ids.
  const [settledRatedIds, setSettledRatedIds] = useState<Set<string>>(
    new Set(),
  );
  const [isDriver, setIsDriver] = useState(false);
  const [roleFilter, setRoleFilter] = useState<"all" | "driver" | "rider">("all");
  const [timeFilter, setTimeFilter] = useState<"upcoming" | "past">("upcoming");
  const [loadError, setLoadError] = useState<string | null>(null);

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

  const ptrRef = useRef<ReturnType<typeof usePullToRefresh> | null>(null);

  // Cross-tab sign-out / account switch: clear the previous account's
  // trips immediately, then reload under the live identity.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    setTrips([]);
    // Per-account settled+rated truth: never let the previous
    // account's done-set suppress this account's settle/rate prompt.
    setSettledRatedIds(new Set());
    setUserId(null);
    setIsDriver(false);
    setPreview(false);
    setNeedsAuth(false);
    setLoadError(null);
    setLoading(true);
    ptrRef.current?.resetFreshness();
    void ptrRef.current?.refreshInitial();
  });

  const loadTrips = useCallback(async (silent = false): Promise<boolean | null> => {
    const seq = ++loadSeqRef.current;
    const epoch = identityEpochRef.current;
    const stale = () => seq !== loadSeqRef.current;
    // Silent (background) refresh: never flash the skeleton, clear
    // filters, or replace good data with an error/auth state on a
    // transient poll failure — the next tick retries.
    const silentBlocked = () =>
      silent && epoch !== identityEpochRef.current;
    if (silent && loadingRef.current) return null;
    if (!silent) {
      setLoading(true);
      setLoadError(null);
      setNeedsAuth(false);
    }

    const db = getDb();
    // Round 17: session-strict id — expired sessions show the sign-in screen,
    // never a stale stored id; cleared localStorage still resolves via the session.
    const storedUserId = await getLiveSessionUserId();
    if (stale() || silentBlocked()) return null;

    if (!db) {
      if (silent) return null;
      if (isBackendConfigured()) {
        setLoadError("حصلت مشكلة وإحنا بنحمّل رحلاتك. جرّب تاني.");
        setLoading(false);
        return false;
      }
      const previewUserId = storedUserId ?? "preview-user";
      setPreview(true);
      setUserId(previewUserId);
      setTrips(createPreviewTrips(previewUserId));
      setLoading(false);
      return null;
    }

    if (!storedUserId) {
      // A silent tick must not yank a loaded list into the sign-in
      // screen on a transient session read; identity invalidation
      // owns real sign-out.
      if (silent) return null;
      setPreview(false);
      setNeedsAuth(true);
      setTrips([]);
      setLoading(false);
      return null;
    }

    if (silent) {
      // Session identity drifted without an invalidation event:
      // never commit another account's list silently.
      if (userIdRef.current !== storedUserId) return null;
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
        .order("id", { ascending: false })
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
          .order("id", { ascending: false })
          .limit(200);

        if (joinedResponse.error) throw joinedResponse.error;

        joinedTrips = (joinedResponse.data ?? []) as unknown as TripRow[];
      }

      const createdResponse = await db
        .from("trips")
        .select(TRIP_PUBLIC_COLUMNS)
        .eq("creator_id", storedUserId)
        .order("departure_window_start", { ascending: false })
        .order("id", { ascending: false })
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

      // Best-effort settled+rated truth for completed cards (Gemini nav
      // spec): done = no unsettled own settlement AND (rated, or the
      // creator who never rates their own trip). Any failure leaves the
      // orange «حساب المشوار والتقييم» primary in place.
      try {
        const completedIds = mergedTrips
          .filter((trip) => trip.status === "completed")
          .map((trip) => trip.id);
        if (completedIds.length === 0) {
          if (!stale() && !silentBlocked()) {
            setSettledRatedIds(new Set());
          }
        } else {
          const [settlementsRes, participantsRes, ratingsRes] = await Promise.all([
            db
              .from("settlements")
              .select("trip_id,payer_id,payee_id,status")
              .in("trip_id", completedIds),
            db
              .from("trip_participants")
              .select("trip_id,user_id,status")
              .in("trip_id", completedIds),
            db
              .from("trip_ratings")
              .select("trip_id")
              .eq("rater_id", storedUserId)
              .in("trip_id", completedIds),
          ]);
          if (!settlementsRes.error && !ratingsRes.error && !participantsRes.error) {
            const ratedIds = new Set(
              ((ratingsRes.data ?? []) as Array<{ trip_id?: string }>).map(
                (row) => row.trip_id,
              ),
            );
            const unsettledIds = new Set(
              (
                (settlementsRes.data ?? []) as Array<{
                  trip_id?: string;
                  payer_id?: string;
                  payee_id?: string;
                  status?: string;
                }>
              )
                .filter(
                  (row) =>
                    (row.payer_id === storedUserId ||
                      row.payee_id === storedUserId) &&
                    row.status !== "settled",
                )
                .map((row) => row.trip_id),
            );
            // Absent settlement row = cash still owed (row is only
            // created on «دفعت»): neutral card requires every boarded
            // non-creator participant to have a settled row.
            const settledPayers = new Map<string, Set<string>>();
            for (const row of (settlementsRes.data ?? []) as Array<{trip_id?:string;payer_id?:string;status?:string}>) {
              if (row.trip_id && row.payer_id && row.status === "settled") {
                if (!settledPayers.has(row.trip_id)) settledPayers.set(row.trip_id, new Set());
                settledPayers.get(row.trip_id)!.add(row.payer_id);
              }
            }
            const expectedPayers = new Map<string, Set<string>>();
            for (const trip of mergedTrips) {
              if (trip.status !== "completed") continue;
              const set = new Set<string>();
              for (const row of (participantsRes.data ?? []) as Array<{trip_id?:string;user_id?:string;status?:string}>) {
                if (row.trip_id === trip.id && row.user_id && row.user_id !== trip.creator_id
                    && ["boarded","completed"].includes(row.status ?? "")) set.add(row.user_id);
              }
              expectedPayers.set(trip.id, set);
            }
            const cashDone = (trip: TripRow) => {
              const expected = expectedPayers.get(trip.id) ?? new Set();
              if (expected.size === 0) return !unsettledIds.has(trip.id);
              const settled = settledPayers.get(trip.id) ?? new Set();
              return [...expected].every((id) => settled.has(id));
            };
            if (!stale() && !silentBlocked()) {
              setSettledRatedIds(
                new Set(
                  mergedTrips
                    .filter(
                      (trip) =>
                        trip.status === "completed" &&
                        cashDone(trip) &&
                        (ratedIds.has(trip.id) ||
                          trip.creator_id === storedUserId),
                    )
                    .map((trip) => trip.id),
                ),
              );
            }
          }
        }
      } catch {
        // Enhancement only; the card primary stays orange.
      }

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
        return true;
      }
      return null;
    } catch {
      if (!stale() && !silent) {
        setLoadError("حصلت مشكلة وإحنا بنجيب رحلاتك. جرّب تاني.");
        setTrips([]);
      }
      return stale() ? null : false;
    } finally {
      if (!stale() && !silent) setLoading(false);
    }
  }, []);

  // Pull-to-refresh coordinator (#814): initial load, 15s silent
  // poll, pull gesture, and refresh button share one single-flight
  // gate; manual refresh uses the silent path so the list never
  // flashes its skeleton over existing trips, and freshness stamps
  // only when a fetch actually succeeds.
  const ptr = usePullToRefresh({
    enabled: !preview && !needsAuth && !loading,
    onRefresh: (mode) => loadTrips(mode !== "initial"),
  });
  const { refreshInitial, refreshSilently } = ptr;
  useEffect(() => {
    ptrRef.current = ptr;
  });
  useEffect(() => {
    void refreshInitial();
  }, [refreshInitial]);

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
  // Shared poller (#939): 15s poll while a trip is live (or list
  // empty), focus/visibility/online refresh in any state, failure
  // backoff with jitter, zero requests offline/hidden. Routed
  // through the pull-to-refresh coordinator (#814).
  usePolling(() => refreshSilently(), {
    intervalMs: hasLiveTrip || listEmpty ? 15_000 : null,
    enabled: !preview && !needsAuth && !loading,
    refreshOnFocus: true,
    canRun: () => !loadingRef.current,
  });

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
      className="min-h-full bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]"
    >
      <div className="mx-auto max-w-[430px] space-y-6 px-4 pb-28 pt-6">
        <PullRefreshIndicator
          pull={ptr.pull}
          refreshing={ptr.refreshing}
          manualFailed={ptr.manualFailed}
          hasSuccess={ptr.lastSuccessAt !== null}
        />
        <header>
          <Link
            href="/home"
            className="tap mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-bold text-[var(--fs-brand-text)]"
          >
            <span aria-hidden="true">→</span>
            ارجع للرئيسية
          </Link>
          <h1 className="text-[24px] font-bold leading-[1.35]">رحلاتي</h1>
          <p className="mt-1 text-[14px] text-[var(--fs-text-muted)]">
            الرحلات اللي إنت عاملها أو مشارك فيها، في مكان واحد. بنعرض أحدث ٢٠٠ مشاركة و٢٠٠ رحلة عملتها، والرحلة اللي خرجت منها مش بتظهر هنا.
          </p>
          {preview ? (
            <p className="mt-1 text-[12px] font-bold text-[var(--fs-brand-text)]">
              دي رحلات تجريبية للمعاينة، مش رحلات حقيقية على حسابك.
            </p>
          ) : null}
          {!loading && !needsAuth && !loadError && !preview ? (
            <div className="mt-3">
              <RefreshBar
                lastSuccessAt={ptr.lastSuccessAt}
                refreshing={ptr.refreshing}
                onRefresh={() => void ptr.refresh()}
                refreshLabel="حدّث رحلاتك"
              />
            </div>
          ) : null}
        </header>

        {loading ? (
          <div className="space-y-3" role="status" aria-live="polite" aria-label="جاري تحميل الرحلات">
            <div className="fs-skel h-48 rounded-[20px]" aria-hidden="true" />
            <div className="fs-skel h-48 rounded-[20px]" aria-hidden="true" />
          </div>
        ) : needsAuth ? (
          <section aria-labelledby="trips-mine-signin-heading" className="fs-card rounded-[20px] p-6 text-center">
            <Car className="mx-auto mb-3 h-10 w-10 text-[var(--fs-text-subtle)]" strokeWidth={1.5} aria-hidden="true" />
            <h2 id="trips-mine-signin-heading" className="mb-2 text-[16px] font-bold">سجّل دخول الأول</h2>
            <p className="mb-5 text-[14px] text-[var(--fs-text-muted)]">
              عشان نقدر نعرض الرحلات المرتبطة بحسابك.
            </p>
            <Link
              href="/auth?mode=signin&redirect=/trips/mine"
              className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              تسجيل الدخول
            </Link>
          </section>
        ) : loadError ? (
          <section aria-labelledby="trips-mine-load-error" className="fs-card rounded-[20px] p-6 text-center">
            <p id="trips-mine-load-error" role="alert" className="mb-5 text-[14px] font-semibold text-[var(--fs-danger)]">{loadError}</p>
            <button
              type="button"
              onClick={() => void ptr.refreshInitial()}
              className="tap flex h-[52px] w-full items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
            >
              جرّب تاني
            </button>
          </section>
        ) : trips.length === 0 ? (
          <EmptyState
            icon={Route}
            headingId="trips-mine-empty-heading"
            title="مفيش رحلات ظاهرة هنا"
            description="أول ما تعمل رحلة أو تنضم لرحلة مع صحابك، هتلاقيها هنا. الرحلة اللي خرجت منها مش بتظهر في القائمة، والقائمة محدودة بأحدث ٢٠٠ مشاركة و٢٠٠ رحلة عملتها."
            primaryAction={{ label: "دوّر على رحلة تنضم لها", href: "/home" }}
            secondaryAction={{ label: "ابدأ رحلة جديدة", href: "/commute/new" }}
          />
        ) : (
          <div className="space-y-3">
            <p className="text-[12px] font-semibold text-[var(--fs-text-muted)] tabular-nums">
              {trips.length === 1
                ? "عندك رحلة واحدة مسجّلة"
                : trips.length === 2
                  ? "عندك رحلتين مسجّلين"
                  : trips.length <= 10
                    ? `عندك ${trips.length} رحلات مسجّلة`
                    : `عندك ${trips.length} رحلة مسجّلة`}
              {trips.length >= 200
                ? " — القائمة محدودة بأحدث ٢٠٠ مشاركة و٢٠٠ رحلة عملتها، فالأقدم ممكن ميظهرش"
                : ""}
            </p>
            <div
              className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-1"
              role="group"
              aria-label="تصفية الرحلات بالوقت"
            >
              {(
                [
                  { value: "upcoming", label: "الحالية والقادمة" },
                  { value: "past", label: "السابقة" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  aria-pressed={timeFilter === tab.value}
                  onClick={() => setTimeFilter(tab.value)}
                  className={`tap min-h-[44px] rounded-xl px-2 py-2 text-[14px] font-bold transition active:scale-[0.98] ${
                    timeFilter === tab.value
                      ? "bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]"
                      : "text-[var(--fs-text-muted)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {isDriver ? (
              <div
                className="grid grid-cols-3 gap-1 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-1"
                role="group"
                aria-label="تصفية الرحلات"
              >
                {(
                  [
                    { value: "all", label: "الكل" },
                    { value: "driver", label: "كسائق" },
                    { value: "rider", label: "كمشارك" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    aria-pressed={roleFilter === tab.value}
                    onClick={() => setRoleFilter(tab.value)}
                    className={`tap min-h-[44px] rounded-xl px-2 py-2 text-[14px] font-bold transition active:scale-[0.98] ${
                      roleFilter === tab.value
                        ? "bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]"
                        : "text-[var(--fs-text-muted)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            ) : null}

            {visibleTrips.length === 0 ? (
              <EmptyState
                live
                icon={Route}
                headingId="trips-mine-filter-empty-heading"
                title={
                  isDriver && roleFilter !== "all"
                    ? "مفيش رحلات مطابقة للتصفية دي"
                    : timeFilter === "upcoming"
                      ? "مفيش رحلات حالية أو قادمة عندك دلوقتي"
                      : "مفيش رحلات فاتت لسه"
                }
                description={
                  isDriver && roleFilter !== "all"
                    ? "رحلاتك موجودة، بس مفيش منها حاجة مطابقة لاختيارك الحالي. امسح التصفية وشوفها كلها."
                    : timeFilter === "upcoming"
                      ? "دوّر على رحلة على خطك تنضم لها، أو شوف رحلاتك اللي فاتت."
                      : "أول ما رحلة من رحلاتك تخلص، هتلاقيها هنا. لحد ما ده يحصل، شوف رحلاتك الحالية والقادمة."
                }
                primaryAction={
                  isDriver && roleFilter !== "all"
                    ? {
                        label: "امسح التصفية واعرض الكل",
                        onClick: () => setRoleFilter("all"),
                      }
                    : timeFilter === "upcoming"
                      ? { label: "دوّر على رحلة تنضم لها", href: "/home" }
                      : {
                          label: "اعرض الحالية والقادمة",
                          onClick: () => setTimeFilter("upcoming"),
                        }
                }
                secondaryAction={
                  isDriver && roleFilter !== "all"
                    ? { label: "دوّر على رحلة تنضم لها", href: "/home" }
                    : timeFilter === "upcoming"
                      ? {
                          label: "شوف رحلاتك اللي فاتت",
                          onClick: () => setTimeFilter("past"),
                        }
                      : { label: "دوّر على رحلة تنضم لها", href: "/home" }
                }
              />
            ) : null}

            {visibleTrips.map((trip) => {
              const status = tripStatusMeta(trip.status);
              // A matching/locked trip whose window already ended is in
              // «السابقة» — its chip/CTA must not still say «لسه
              // بنتجمّع» / «افتح اللوبي والشات» as if it were live.
              const windowEnded =
                (trip.status === "matching" || trip.status === "locked") &&
                !!trip.departure_window_end &&
                new Date(trip.departure_window_end).getTime() < Date.now();
              const isCreator =
                trip.creator_id === userId || trip.created_by === userId;
              const lobbyHref = `/trips/${encodeURIComponent(trip.id)}/lobby`;
              // Gemini nav spec (2026-12-17): the card primary follows
              // the trip status so meetup (PIN/arrival) and summary
              // (cash/rating) are never orphaned pages.
              const meetupHref = `/trips/${encodeURIComponent(trip.id)}/meetup`;
              const summaryHref = `/trips/${encodeURIComponent(trip.id)}/summary`;
              const isDriverTrip = trip.trip_mode === "driver_carpool";
              const primary =
                !isDriverTrip &&
                (trip.status === "boarding" ||
                  trip.status === "in_progress" ||
                  trip.status === "completed")
                  ? {
                      href: lobbyHref,
                      label: "افتح اللوبي والشات",
                      neutral: false,
                      live: trip.status !== "completed",
                    }
                  : trip.status === "boarding"
                  ? {
                      href: meetupHref,
                      label: isCreator
                        ? "أكّد وصولك واعرض كود الركوب"
                        : "أكّد وصولك وركوبك",
                      neutral: false,
                      live: true,
                    }
                  : trip.status === "in_progress"
                    ? {
                        href: meetupHref,
                        label: isCreator
                          ? "متابعة الركاب وإنهاء الرحلة"
                          : "متابعة الرحلة",
                        neutral: false,
                        live: false,
                      }
                    : trip.status === "completed"
                      ? settledRatedIds.has(trip.id)
                        ? {
                            href: summaryHref,
                            label: "ملخص المشوار",
                            neutral: true,
                            live: false,
                          }
                        : {
                            href: summaryHref,
                            label: isCreator
                              ? "حساب المشوار"
                              : "حساب المشوار والتقييم",
                            neutral: false,
                            live: false,
                          }
                      : trip.status === "cancelled"
                        ? {
                            href: lobbyHref,
                            label: "شوف تفاصيل الإلغاء",
                            neutral: true,
                            live: false,
                          }
                        : windowEnded
                          ? {
                              href: lobbyHref,
                              label: "شوف تفاصيل الرحلة",
                              neutral: true,
                              live: false,
                            }
                          : {
                              href: lobbyHref,
                              label: "افتح اللوبي والشات",
                              neutral: false,
                              live: false,
                            };
              const showChatLink =
                trip.status === "boarding" ||
                trip.status === "in_progress" ||
                trip.status === "completed";

              return (
                <article
                  key={trip.id}
                  className="fs-card space-y-3 rounded-[20px] p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={status.className}>
                      {windowEnded ? "ميعادها عدى" : status.label}
                    </span>
                    <span
                      className={`${chipBase} ${
                        isCreator
                          ? "bg-[var(--fs-surface-2)] text-[var(--fs-text)]"
                          : "bg-[var(--fs-surface-2)] text-[var(--fs-text-muted)]"
                      }`}
                    >
                      {isCreator ? "إنت منشئ الرحلة" : "إنت مشارك"}
                    </span>
                    <span
                      className={`${chipBase} ${
                        trip.trip_mode === "driver_carpool"
                          ? "bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]"
                          : "bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]"
                      }`}
                    >
                      {trip.trip_mode === "driver_carpool"
                        ? "رحلة سائق"
                        : "غرفة تجمع"}
                    </span>
                  </div>

                  <h2 className="text-[16px] font-bold leading-6">
                    {trip.destination_label ?? "وجهة الرحلة غير محددة"}
                  </h2>

                  <dl className="space-y-2 text-[14px] text-[var(--fs-text-muted)] tabular-nums">
                    <div>
                      <dt className="inline font-bold text-[var(--fs-text)]">من: </dt>
                      <dd className="inline">
                        {/* Round 16: trips has no origin_label column, so
                            this always showed "نقطة البداية مش محددة".
                            Every trip starts at the university. */}
                        {trip.origin_label ?? "جامعة هليوبوليس"}
                      </dd>
                    </div>
                    {!windowEnded &&
                    (trip.status === "matching" ||
                      trip.status === "locked") &&
                    typeof trip.seats_available === "number" ? (
                      <div>
                        <dt className="inline font-bold text-[var(--fs-text)]">
                          الأماكن:{" "}
                        </dt>
                        <dd className="inline">
                          {trip.seats_available <= 0
                            ? "اكتملت"
                            : trip.seats_available === 1
                              ? "فاضل مكان واحد"
                              : trip.seats_available === 2
                                ? "فاضل مكانين"
                                : trip.seats_available <= 10
                                  ? `فاضل ${trip.seats_available} أماكن`
                                  : `فاضل ${trip.seats_available} مكان`}
                          {trip.status === "locked" && trip.seats_available > 0
                            ? " (التجمع اتأكد)"
                            : ""}
                          {trip.trip_mode === "driver_carpool" &&
                          trip.price_per_seat_egp
                            ? ` · المقعد بـ ${new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 }).format(trip.price_per_seat_egp)} ج.م`
                            : ""}
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt className="font-bold text-[var(--fs-text)]">التحرك:</dt>
                      <dd>
                        {trip.departure_window_start ? (
                          <time dateTime={trip.departure_window_start}>
                            {formatDateTime(trip.departure_window_start)}
                          </time>
                        ) : (
                          formatDateTime(trip.departure_window_start)
                        )}
                      </dd>
                      {trip.departure_window_end && formatTime(trip.departure_window_end) && (
                        <dd className="text-[12px]">
                          لحد{" "}
                          <time dateTime={trip.departure_window_end}>
                            {trip.departure_window_start &&
                          new Intl.DateTimeFormat("en-CA", {
                            timeZone: "Africa/Cairo",
                          }).format(new Date(trip.departure_window_start)) ===
                            new Intl.DateTimeFormat("en-CA", {
                              timeZone: "Africa/Cairo",
                            }).format(new Date(trip.departure_window_end))
                              ? formatTime(trip.departure_window_end)
                              : formatDateTime(trip.departure_window_end)}
                          </time>
                        </dd>
                      )}
                    </div>
                  </dl>

                  <Link
                    href={primary.href}
                    aria-label={`${primary.label} — رحلة ${trip.destination_label ?? "وجهتها غير محددة"}`}
                    className={`tap flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-bold transition active:scale-[0.985] ${
                      primary.neutral
                        ? "bg-[var(--fs-surface-2)] text-[var(--fs-text)]"
                        : "bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]"
                    }`}
                  >
                    {primary.live ? (
                      <span
                        className="h-2 w-2 shrink-0 animate-pulse motion-reduce:animate-none rounded-full bg-[var(--fs-on-brand)]"
                        aria-hidden="true"
                      />
                    ) : null}
                    {primary.label}
                  </Link>

                  {/* Invite classmates (#829) while the trip is
                      still joinable; renders nothing once booking
                      closes, seats fill, or the window passes. */}
                  <ShareTripButton
                    tripId={trip.id}
                    destinationLabel={trip.destination_label ?? null}
                    departureWindowStart={trip.departure_window_start ?? null}
                    departureWindowEnd={trip.departure_window_end ?? null}
                    status={trip.status ?? null}
                    seatsAvailable={trip.seats_available ?? null}
                    genderPolicy={trip.gender_policy ?? null}
                  />

                  {showChatLink ? (
                    <div className="mt-3 flex items-center justify-between px-1">
                      <Link
                        href={lobbyHref}
                        aria-label={`${trip.status === "completed" ? "شوف شات" : "ارجع لشات"} رحلة ${trip.destination_label ?? "وجهتها غير محددة"}`}
                        className="tap inline-flex min-h-[44px] items-center py-1 text-[14px] font-semibold text-[var(--fs-brand-text)] underline-offset-4 transition hover:underline"
                      >
                        {trip.status === "completed" ? "💬 شوف الشات" : "💬 ارجع للشات"}
                      </Link>
                      <Link
                        href={`/safety?trip_id=${encodeURIComponent(trip.id)}`}
                        className="tap inline-flex min-h-[44px] items-center py-1 text-[12px] font-semibold text-[var(--fs-text-muted)] underline-offset-4 transition hover:text-[var(--fs-danger)] hover:underline"
                      >
                        بلّغ عن مشكلة في الرحلة دي
                      </Link>
                    </div>
                  ) : (
                    <Link
                      href={`/safety?trip_id=${encodeURIComponent(trip.id)}`}
                      className="tap flex min-h-[44px] items-center justify-center py-1 text-center text-[12px] font-semibold text-[var(--fs-text-muted)] underline-offset-4 transition hover:text-[var(--fs-danger)] hover:underline"
                    >
                      بلّغ عن مشكلة في الرحلة دي
                    </Link>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}

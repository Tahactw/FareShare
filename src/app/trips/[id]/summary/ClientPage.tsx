"use client";


import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getDb,
  getLiveSessionUserId,
  isBackendConfigured,
  platformFeeFor,
  TRIP_PUBLIC_COLUMNS,
} from "@/lib/backend";
import { resolveTripId } from "@/lib/trip-id";
import {
  mergeSettlements,
  type SettlementStatus,
} from "@/lib/settlement-merge";
import {
  canConfirmSettlement,
  canDisputeSettlement,
  canWaiveSettlement,
  canWithdrawDispute,
  disputeWithdrawTarget,
  normalizeDisputeReason,
  settlementReceipt,
  DISPUTE_REASON_MAX,
} from "@/lib/settlement-dispute";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import { haptic } from "@/lib/haptics";
import { useToast } from "@/components/Toast";
import { isOffline, offlineActionMessage } from "@/lib/offline";
import { capCodePoints } from "@/lib/invisible-controls";

type TripMode = "driver_carpool" | "rider_split";
type PaymentMethod = "cash" | "instapay" | "mobile_wallet";
type Money = number | string | null;

type TripRow = {
  id: string;
  creator_id: string;
  trip_mode: TripMode;
  destination_label: string | null;
  departure_window_start: string | null;
  price_per_seat_egp: Money;
  estimated_total_fare_egp: Money;
  actual_total_fare_egp: Money;
  status: string | null;
};

type ParticipantRow = {
  id?: string;
  user_id: string;
  seats_reserved: Money;
  status?: string | null;
  role?: string | null;
  boarded_at?: string | null;
  checked_in_at?: string | null;
  seats_boarded?: Money;
  boarded_seats?: Money;
};

type SettlementRow = {
  id?: string;
  trip_id: string;
  payer_id: string;
  payee_id: string;
  gross_amount_egp: Money;
  platform_fee_egp: Money;
  net_payee_amount_egp: Money;
  calculation_breakdown: Record<string, unknown> | null;
  payment_method: PaymentMethod | null;
  payer_marked_paid_at: string | null;
  payee_confirmed_at: string | null;
  status: SettlementStatus;
  dispute_reason?: string | null;
  disputed_by?: string | null;
  disputed_at?: string | null;
  dispute_from_status?: string | null;
  updated_at?: string | null;
};

type ProfileRow = {
  id: string;
  user_id?: string;
  full_name?: string | null;
  display_name?: string | null;
  name?: string | null;
  instapay_handle?: string | null;
  wallet_phone?: string | null;
};

type DbResult<T> = {
  data: T | null;
  error: { message: string; code?: string | null } | null;
};

const CARD = "fs-card p-5 sm:p-6";
// Cash only (Taha, 2026-12-10, option 3): InstaPay/wallet details could
// never reach the payer under RLS, so the misleading UI is removed.
const PAYMENT_METHODS: { id: PaymentMethod; label: string }[] = [
  { id: "cash", label: "كاش" },
];

type RatingDuplicateOutcome = "duplicate" | "session" | "generic";

function classifyRatingDuplicateOutcome(args: {
  rowExists: boolean;
  oracleFailed: boolean;
  liveId: string | null;
  mountId: string;
}): RatingDuplicateOutcome {
  if (args.oracleFailed) return "generic";
  if (args.rowExists) return "duplicate";
  if (args.liveId === null || args.liveId !== args.mountId) return "session";
  return "generic";
}

function toNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function seatsOf(participant: ParticipantRow): number {
  return Math.max(0, Math.trunc(toNumber(participant.seats_reserved)));
}

function money(value: unknown): string {
  return `${new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 }).format(toNumber(value))} ج.م`;
}

function dateTime(
  value: string | null | undefined,
  // Campus departure is a Cairo wall-clock time; settlement marks are
  // personal event timestamps and stay device-local.
  cairoWallClock = false,
): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ar-EG", {
    dateStyle: "medium",
    timeStyle: "short",
    ...(cairoWallClock ? { timeZone: "Africa/Cairo" } : {}),
  }).format(date);
}

function hasBoardingMetadata(participant: ParticipantRow): boolean {
  return (
    participant.boarded_at != null ||
    participant.checked_in_at != null ||
    participant.seats_boarded != null ||
    participant.boarded_seats != null ||
    ["boarded", "completed", "no_show", "cancelled"].includes(participant.status ?? "")
  );
}

// Boarding evidence (issue #798): PIN-confirmed boarding stamps
// boarded_at and flips status to 'boarded'; 'completed' is the future
// lifecycle equivalent. checked_in_at / seats_boarded are legacy
// equivalents totalBoardedSeats already counts. A rider with none of
// these on a completed trip never boarded and must not be charged.
function hasBoardingEvidence(participant: ParticipantRow): boolean {
  return (
    participant.boarded_at != null ||
    participant.checked_in_at != null ||
    toNumber(participant.seats_boarded) > 0 ||
    toNumber(participant.boarded_seats) > 0 ||
    participant.status === "boarded" ||
    participant.status === "completed"
  );
}

// Older trips recorded no boarding metadata for anyone; totalBoardedSeats
// treats all reserved seats as boarded there, so payment eligibility
// must not suddenly block those riders either.
function assumeAllBoardedLegacy(participants: ParticipantRow[]): boolean {
  const riders = participants.filter(
    (participant) =>
      participant.role !== "driver" &&
      participant.status !== "cancelled" &&
      participant.status !== "left",
  );
  return (
    riders.length > 0 &&
    !riders.some(
      (participant) =>
        hasBoardingEvidence(participant) || participant.status === "no_show",
    )
  );
}

function totalBoardedSeats(participants: ParticipantRow[]): number {
  // Round 18: the driver is a participant row too (role 'driver', since R18)
  // but never a paying rider — their seat must not count as a boarded seat.
  // Round 20: riders who left (status 'cancelled') never rode — they must
  // not count either, and must not make the "assume all boarded" fallback
  // count them.
  const riders = participants.filter(
    (participant) =>
      participant.role !== "driver" &&
      participant.status !== "cancelled" &&
      participant.status !== "left",
  );
  // Older trips without boarding metadata treat all reserved seats as boarded.
  const assumeAllBoarded =
    riders.length > 0 && !riders.some(hasBoardingMetadata);

  return riders.reduce((total, participant) => {
    const explicitSeats = participant.seats_boarded ?? participant.boarded_seats;
    if (explicitSeats != null) {
      return total + Math.max(0, Math.trunc(toNumber(explicitSeats)));
    }
    if (
      assumeAllBoarded ||
      participant.boarded_at ||
      participant.checked_in_at ||
      participant.status === "boarded" ||
      participant.status === "completed"
    ) {
      return total + seatsOf(participant);
    }
    return total;
  }, 0);
}

function calculateShare(
  trip: TripRow,
  participant: ParticipantRow,
  boardedSeats: number,
): number {
  const seats = seatsOf(participant);
  if (trip.trip_mode === "driver_carpool") {
    return seats * toNumber(trip.price_per_seat_egp);
  }

  if (boardedSeats <= 0) return 0;
  const fare = toNumber(
    trip.actual_total_fare_egp ?? trip.estimated_total_fare_egp ?? 0,
  );
  const rawShare = (fare / boardedSeats) * seats;
  return Math.round(rawShare / 5) * 5;
}

function shareBreakdown(
  trip: TripRow,
  participant: ParticipantRow,
  boardedSeats: number,
): Record<string, unknown> {
  const seats = seatsOf(participant);
  if (trip.trip_mode === "driver_carpool") {
    return {
      trip_mode: trip.trip_mode,
      seats_reserved: seats,
      price_per_seat_egp: toNumber(trip.price_per_seat_egp),
      formula: "seats_reserved * price_per_seat_egp",
    };
  }

  const fare = toNumber(
    trip.actual_total_fare_egp ?? trip.estimated_total_fare_egp ?? 0,
  );
  const rawShare = boardedSeats > 0 ? (fare / boardedSeats) * seats : 0;
  return {
    trip_mode: trip.trip_mode,
    seats_reserved: seats,
    total_fare_egp: fare,
    fare_source:
      trip.actual_total_fare_egp != null ? "actual_total_fare_egp" : "estimated_total_fare_egp",
    total_boarded_seats: boardedSeats,
    unrounded_share_egp: rawShare,
    rounding: "nearest_5_egp",
    formula: "(total_fare / total_boarded_seats) * seats_reserved, rounded to nearest 5 EGP",
  };
}

function requiredData<T>(result: DbResult<T>): T {
  if (result.error) {
    const error: Error & { code?: string } = new Error(result.error.message);
    if (result.error.code != null) error.code = result.error.code;
    throw error;
  }
  if (result.data == null) throw new Error("Empty database response");
  return result.data;
}

// Session-strict identity (same pattern as PRs #31/#32/#33/#37/#38): the
// live session is the only source of truth. A localStorage fallback would
// resurrect a stale id after the session expires, hiding the guest notice
// and rendering pay/receive/rate controls for a dead identity (writes fail
// RLS). A signed-in user with cleared localStorage still resolves via the
// live session. Preview mode sets "preview-rider" and returns before load().

function createPreview(tripId: string): {
  trip: TripRow;
  participants: ParticipantRow[];
  settlements: SettlementRow[];
  profiles: ProfileRow[];
} {
  const now = new Date();
  return {
    trip: {
      id: tripId,
      creator_id: "preview-captain",
      trip_mode: "rider_split",
      destination_label: "مدينة زويل — البوابة الرئيسية",
      departure_window_start: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
      price_per_seat_egp: 75,
      estimated_total_fare_egp: 240,
      actual_total_fare_egp: 240,
      status: "completed",
    },
    participants: [
      {
        id: "preview-participant-me",
        user_id: "preview-rider",
        seats_reserved: 2,
        status: "boarded",
        boarded_at: now.toISOString(),
      },
      {
        id: "preview-participant-other",
        user_id: "preview-rider-other",
        seats_reserved: 1,
        status: "boarded",
        boarded_at: now.toISOString(),
      },
    ],
    settlements: [
      {
        id: "preview-settlement-other",
        trip_id: tripId,
        payer_id: "preview-rider-other",
        payee_id: "preview-captain",
        gross_amount_egp: 80,
        platform_fee_egp: 0,
        net_payee_amount_egp: 80,
        calculation_breakdown: { source: "preview" },
        payment_method: "instapay",
        payer_marked_paid_at: now.toISOString(),
        payee_confirmed_at: null,
        status: "payer_sent",
        dispute_reason: null,
        disputed_by: null,
        disputed_at: null,
        dispute_from_status: null,
        updated_at: now.toISOString(),
      },
    ],
    profiles: [
      {
        id: "preview-captain",
        full_name: "كريم — مستلم الفلوس",
        instapay_handle: "karim.fareshare@instapay",
        wallet_phone: "01001234567",
      },
      { id: "preview-rider", full_name: "مريم" },
      { id: "preview-rider-other", full_name: "عمر" },
    ],
  };
}

function settlementStatusLabel(status: SettlementStatus): string {
  const labels: Record<SettlementStatus, string> = {
    pending: "مستني الدفع",
    payer_sent: "الراكب قال إنه دفع",
    settled: "الاستلام اتأكد",
    disputed: "فيه مشكلة في الدفع",
    waived: "المبلغ اتعفى منه",
  };
  return labels[status];
}

function paymentMethodLabel(method: PaymentMethod | null): string {
  if (method === "instapay") return "InstaPay";
  if (method === "mobile_wallet") return "محفظة موبايل";
  if (method === "cash") return "كاش";
  return "لسه محددش";
}

function PreviewNotice() {
  return (
    <div className="rounded-2xl border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] px-4 py-3 text-sm leading-6 text-[var(--fs-amber-text)]">
      <strong>وضع المعاينة شغّال:</strong> مفيش اتصال بقاعدة البيانات دلوقتي. بنعرض
      بيانات تجريبية، وأي دفع أو تأكيد هيتغيّر في الصفحة دي بس ومش هيتبعت للسيرفر.
    </div>
  );
}

// Keyed by trip id: client-side navigation from trip A's summary
// to trip B's reuses this component instance, so without the key
// the rating, dispute reason, payment method and A's settlements
// would carry into B while the handlers target B. The key forces
// a full remount per trip (lobby pattern).
export default function TripSummaryPage() {
  const params = useParams<{ id: string }>();
  const tripId = resolveTripId(params.id);
  return <TripSummaryPageInner key={tripId} />;
}

function TripSummaryPageInner() {
  const params = useParams<{ id: string }>();
  const tripId = resolveTripId(params.id);
  const db = useMemo(() => getDb(), []);
  // Preview seed is only for a genuinely unconfigured backend. A
  // configured backend whose client failed to initialise also makes
  // getDb() null, but seeding there would show a fake settlement
  // (amount + InstaPay/wallet handles) as if it were this trip's.
  const isPreview = !db && !isBackendConfigured();

  const [trip, setTrip] = useState<TripRow | null>(null);
  const [participants, setParticipants] = useState<ParticipantRow[]>([]);
  const [settlements, setSettlements] = useState<SettlementRow[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ProfileRow>>({});
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  // Issue #936 slice 3: success confirmations go to the global Toast;
  // inline feedback is error-only now.
  const toast = useToast();
  const [feedback, setFeedback] = useState<{
    type: "error";
    text: string;
  } | null>(null);
  const [rating, setRating] = useState(0);
  const [ratingMessage, setRatingMessage] = useState<string | null>(null);
  const [existingRating, setExistingRating] = useState<number | null>(null);
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  // Issue #933 dispute form state, keyed by settlement id (or
  // "own-new" when the payer disputes before any row exists).
  const [disputeOpenKey, setDisputeOpenKey] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState("");
  const [waiveConfirmKey, setWaiveConfirmKey] = useState<string | null>(null);

  // Epoch guard: results from a load started before a cross-tab
  // identity change must never commit over the cleared page.
  const loadEpochRef = useRef(0);
  // Dedicated identity epoch (Gemini review: do not reuse loadEpochRef,
  // which tracks load/poll cycles). Bumped ONLY on cross-tab identity
  // invalidation; async handlers capture it and drop post-await state
  // writes if the account changed mid-flight (profile/subcard pattern).
  const identityEpochRef = useRef(0);
  // Load sequence: only the latest-started load may commit, so an
  // older poll cannot land after a newer poll/oracle refresh and
  // overwrite fresher state (Gemini review). Settlement rows also
  // merge monotonically (settlement-merge.ts): a poll that read
  // before a local «دفعت»/confirm write must not regress it.
  const loadSeqRef = useRef(0);
  // Synchronous cross-action locks (lobby/profile pattern): the
  // actionPending/ratingSubmitting state flags only disable buttons
  // after a re-render, so a fast double-tap re-enters the handlers
  // (duplicate settlement/rating inserts, confirm A+B overwriting
  // actionPending, first finally clearing it mid-flight). Settlement
  // actions share one lock; rating is independent (separate table +
  // message slot) and gets its own. Invalidation drops both.
  const actionLockRef = useRef<symbol | null>(null);
  const ratingLockRef = useRef<symbol | null>(null);

  // silent=true is the two-party refresh path (poll/focus/post-action):
  // it replaces only the server snapshot — no loading flash, and it
  // never touches rating/paymentMethod/feedback/actionPending.
  const load = useCallback(async (options: { silent?: boolean } = {}): Promise<boolean> => {
    const silent = options.silent === true;
    const epoch = loadEpochRef.current;
    const seq = ++loadSeqRef.current;
    const epochIsCurrent = () =>
      epoch === loadEpochRef.current && seq === loadSeqRef.current;
    if (!tripId) {
      if (!silent) {
        setLoadError("رقم المشوار مش موجود في اللينك.");
        setLoading(false);
      }
      return true;
    }

    if (!silent) {
      setLoading(true);
      setLoadError(null);
    }

    if (!db) {
      if (isBackendConfigured()) {
        // Configured-but-failed backend: show the load error, never
        // the preview settlement. Silent refresh keeps any snapshot.
        if (!silent) {
          setLoadError("مش قادرين نحمّل ملخص المشوار دلوقتي. جرّب تاني.");
          setLoading(false);
        }
        return false;
      }
      const preview = createPreview(tripId);
      setTrip(preview.trip);
      setParticipants(preview.participants);
      setSettlements(preview.settlements);
      setProfiles(
        Object.fromEntries(preview.profiles.map((profile) => [profile.id, profile])),
      );
      setCurrentUserId("preview-rider");
      if (!silent) setLoading(false);
      return true;
    }

    try {
      const userId = await getLiveSessionUserId();

      const tripResult = (await db
        .from("trips")
        .select(TRIP_PUBLIC_COLUMNS)
        .eq("id", tripId)
        .single()) as DbResult<TripRow>;
      const loadedTrip = requiredData(tripResult);

      const participantsResult = (await db
        .from("trip_participants")
        .select("*")
        .eq("trip_id", tripId)) as DbResult<ParticipantRow[]>;
      const loadedParticipants = requiredData(participantsResult);

      const settlementsResult = (await db
        .from("settlements")
        .select("*")
        .eq("trip_id", tripId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })) as DbResult<SettlementRow[]>;
      const loadedSettlements = requiredData(settlementsResult);

      // Names come from get_trip_members (SECURITY DEFINER, lobby pattern):
      // the embedded join below returns null for other users under the
      // own-row-or-admin user_profiles SELECT policy, so on its own it can
      // only ever resolve the caller's own row (or an admin's view) and
      // nameOf() fell back to a raw id prefix for everyone else. The trip
      // creator is not a participant row on driver_carpool trips, so
      // nameOf() falls back to «صاحب الرحلة» for them.
      const nextProfiles: Record<string, ProfileRow> = {};
      const namesResult = (await db
        .from("trip_participants")
        .select(
          "user_id, user_profiles(full_name, faculty)",
        )
        .eq("trip_id", tripId)) as DbResult<
        Array<{
          user_id?: string;
          user_profiles?:
            | {
                full_name?: string | null;
                faculty?: string | null;
                instapay_handle?: string | null;
                wallet_phone?: string | null;
              }
            | Array<{
                full_name?: string | null;
                faculty?: string | null;
                instapay_handle?: string | null;
                wallet_phone?: string | null;
              }>
            | null;
        }>
      >;
      // Name enhancement is fail-soft (nameOf has fallbacks); a transient
      // embed error must not kill the whole summary load.
      for (const row of namesResult.error ? [] : (namesResult.data ?? [])) {
        const prof = Array.isArray(row.user_profiles)
          ? row.user_profiles[0]
          : row.user_profiles;
        if (row.user_id && prof) {
          nextProfiles[row.user_id] = {
            id: row.user_id,
            user_id: row.user_id,
            full_name: prof.full_name ?? null,
          };
        }
      }

      // Fail-soft: an RPC error (or a guest caller, for whom the RPC's
      // WHERE clause returns an empty set) keeps the embed-derived names.
      const membersResult = await db.rpc("get_trip_members", {
        p_trip_id: tripId,
      });
      if (!membersResult.error && Array.isArray(membersResult.data)) {
        for (const member of membersResult.data as Array<
          Record<string, unknown>
        >) {
          const memberId =
            typeof member.user_id === "string" ? member.user_id : "";
          const memberName =
            typeof member.full_name === "string" ? member.full_name : "";
          if (!memberId || !memberName) continue;
          const existing = nextProfiles[memberId];
          nextProfiles[memberId] = {
            ...existing,
            id: memberId,
            user_id: memberId,
            full_name: memberName,
          };
        }
      }

      if (!epochIsCurrent()) return true;
      // A successful (silent) recovery must clear a previous load
      // error, or the recovered snapshot stays hidden behind it.
      setLoadError(null);
      setCurrentUserId(userId);
      setTrip(loadedTrip);
      setParticipants(loadedParticipants);
      setSettlements((current) =>
        mergeSettlements(current, loadedSettlements, tripId),
      );
      setProfiles(nextProfiles);

      // Rating sync is safe on silent refresh too: it only writes
      // when a stored rating exists (already-rated truth, e.g. rated
      // in another tab); with no stored rating it touches nothing, so
      // an in-progress star selection is never reset.
      if (userId && userId !== loadedTrip.creator_id) {
        try {
          const ratingResult = (await db
            .from("trip_ratings")
            .select("stars")
            .eq("trip_id", tripId)
            .eq("rater_id", userId)) as DbResult<Array<{ stars: number }>>;
          if (!epochIsCurrent()) return true;
          const existing = ratingResult.data?.[0];
          if (existing) {
            setExistingRating(existing.stars);
            setRating(existing.stars);
            setRatingMessage(`قيّمت صاحب الرحلة بـ ${existing.stars} من ٥، والتقييم مش قابل للتعديل.`);
          }
        } catch {
          // Ratings are best-effort on load; the widget still works without this.
        }
      }
      return true;
    } catch (caughtError) {
      if (!epochIsCurrent()) return true;
      const code =
        typeof caughtError === "object" &&
        caughtError !== null &&
        "code" in caughtError &&
        typeof (caughtError as { code?: unknown }).code === "string"
          ? (caughtError as { code: string }).code
          : undefined;

      if (code === "PGRST116" || code === "22P02") {
        // PGRST116 from the trip .single() means the trip is unreadable to this
        // caller (guest/non-verified), not a transient failure; the !trip
        // render's fallback already covers it. 22P02 is the same outcome for
        // a malformed link id (e.g. /trips/abc/summary → .eq('id','abc') on
        // the UUID PK → «invalid input syntax for type uuid»): no trip to
        // show, and retrying the same id can never succeed — so it gets the
        // same fallback instead of the generic load error (PR #125 pattern).
        return true;
      }

      // A failed silent refresh keeps the last good snapshot and
      // retries on the next poll/focus — no error takeover.
      if (!silent) {
        setLoadError("حصلت مشكلة وإحنا بنحمّل الحساب. جرّب تحمّل الصفحة كمان مرة.");
      }
      return false;
    } finally {
      if (!silent && epochIsCurrent()) setLoading(false);
    }
  }, [db, tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Cross-tab sign-out / account switch: clear the previous account's
  // snapshot + rating/action state immediately, then foreground-load
  // under the live identity.
  useAuthIdentityInvalidation(() => {
    loadEpochRef.current += 1;
    identityEpochRef.current += 1;
    actionLockRef.current = null;
    ratingLockRef.current = null;
    setCurrentUserId(null);
    setTrip(null);
    setParticipants([]);
    setSettlements([]);
    setProfiles({});
    setExistingRating(null);
    setRating(0);
    setRatingMessage(null);
    setRatingSubmitting(false);
    setPaymentMethod("cash");
    setDisputeOpenKey(null);
    setDisputeReason("");
    setWaiveConfirmKey(null);
    setFeedback(null);
    setActionPending(null);
    setLoadError(null);
    void load();
  });

  // Two-party settlement refresh: the counterparty's action (rider
  // «دفعت» -> payer_sent, driver confirm -> settled) must appear
  // without a manual reload. Visible-tab poll + immediate refresh on
  // focus/visibility return; backs off once everything is settled
  // (never hard-stops: a new participant/settlement can still land).
  const allSettlementsSettled =
    settlements.length > 0 &&
    settlements.every(
      (settlement) =>
        settlement.status === "settled" || settlement.status === "waived",
    );
  const summaryPollMs = allSettlementsSettled ? 30_000 : 5_000;

  // Shared poller (#939): 5s/30s cadence as above, failure backoff
  // with jitter, zero requests offline/hidden, immediate resume on
  // online/visible/focus, no overlapping loads.
  usePolling(() => load({ silent: true }), {
    intervalMs: summaryPollMs,
    enabled: Boolean(db) && Boolean(tripId) && !loading,
    refreshOnFocus: true,
  });

  const boardedSeats = useMemo(() => totalBoardedSeats(participants), [participants]);
  const participantShares = useMemo(
    () =>
      trip
        ? participants
            .filter(
              (participant) =>
                participant.role !== "driver" &&
                participant.status !== "cancelled" &&
                participant.status !== "left",
            )
            .map((participant) => ({
              participant,
              // Issue #798: after completion, a rider with no boarding
              // evidence owes nothing — never display a fare for them.
              share:
                trip.status === "completed" &&
                !hasBoardingEvidence(participant) &&
                !assumeAllBoardedLegacy(participants)
                  ? 0
                  : calculateShare(trip, participant, boardedSeats),
            }))
        : [],
    [boardedSeats, participants, trip],
  );

  const payeeId = trip?.creator_id ?? "";
  const myParticipant = participants.find(
    (participant) => participant.user_id === currentUserId,
  );
  // Match by payer only, never by current payee: leave_trip transfers
  // creator_id to the next member when the creator leaves a matching
  // rider_split trip, so a settlement already recorded to the previous
  // creator must still count as this rider's payment — matching on
  // payee_id === creator hid it and offered «دفعت» again, inserting a
  // second settlement to the new creator for the same cash. Prefer a
  // payer_sent/settled row if historical duplicates exist.
  const ownSettlements = settlements.filter(
    (settlement) => settlement.payer_id === currentUserId,
  );
  const ownSettlement =
    ownSettlements.find(
      (settlement) =>
        settlement.status === "payer_sent" ||
        settlement.status === "settled" ||
        settlement.status === "disputed",
    ) ?? ownSettlements[0];
  // Cash only (Taha): a legacy instapay/mobile_wallet settlement must not
  // sync into the editable payment state — pressing «دفعت» would rewrite
  // the record as non-cash while the UI only offers cash. Historical
  // method is display-only via paymentMethodLabel.

  const isPayee = Boolean(currentUserId && currentUserId === payeeId);
  const isRider = Boolean(myParticipant && currentUserId) && !isPayee;
  // Rating is boarded-only by RLS (trip_ratings_insert_participant,
  // migration 20261212073500): joining makes a rider 'confirmed'
  // immediately, so confirmed/arrived riders could rate the creator
  // before any ride and leave. 'boarded' (PIN-confirmed at meetup) is
  // the proof of co-presence. Gate the widget on the same rule,
  // otherwise guests get a dead submit button (submitRating returns
  // silently) and not-yet-boarded riders get a misleading generic
  // error when RLS rejects the insert.
  const canRate =
    isRider &&
    ["boarded", "completed"].includes(myParticipant?.status ?? "");
  const ratingOpensAfterBoarding =
    isRider &&
    ["confirmed", "arrived_meetup"].includes(myParticipant?.status ?? "");
  // Paying is participant-only by RLS (settlements_insert_payer, migration
  // 20261209203000): the payer must be a participant with status in this
  // wider set (cash can change hands at the curb before boarding). Gate the pay section on the same rule, otherwise a rider who left
  // the trip ('cancelled' via leave_trip) — or 'no_show' / 'requested' —
  // sees «ادفع نصيبك» with a working «دفعت» button whose insert RLS always
  // rejects (WRITE_CONFLICT → futile generic retry). Same pattern as canRate
  // above (PR #22 / PR #117).
  const canPay =
    isRider &&
    ["confirmed", "arrived_meetup", "boarded", "completed"].includes(
      myParticipant?.status ?? "",
    );
  const paymentLocked =
    ownSettlement?.status === "payer_sent" ||
    ownSettlement?.status === "settled" ||
    ownSettlement?.status === "disputed" ||
    ownSettlement?.status === "waived";
  // Issue #798: cash can change hands at the curb before boarding, so
  // confirmed/arrived riders may pay while the trip is live. Once the
  // trip completes, initiating a settlement requires boarding evidence
  // (legacy trips with no boarding metadata for anyone excepted, same
  // fallback as totalBoardedSeats). An already-recorded payer_sent /
  // settled row stays visible — that cash really moved before boarding.
  const unboardedAfterCompletion =
    trip?.status === "completed" &&
    myParticipant != null &&
    !hasBoardingEvidence(myParticipant) &&
    !assumeAllBoardedLegacy(participants);
  const canInitiatePayment = canPay && !unboardedAfterCompletion;
  const myShare =
    trip && myParticipant
      ? unboardedAfterCompletion && !paymentLocked
        ? 0
        : calculateShare(trip, myParticipant, boardedSeats)
      : 0;

  function nameOf(userId: string): string {
    if (userId === currentUserId) return "إنت";
    if (trip && userId === trip.creator_id) return "صاحب الرحلة";
    const profile = profiles[userId];
    return (
      profile?.full_name ||
      profile?.display_name ||
      profile?.name ||
      `مستخدم ${userId.slice(0, 6)}`
    );
  }

  function putSettlement(saved: SettlementRow) {
    setSettlements((current) => {
      const index = current.findIndex(
        (item) =>
          (saved.id != null && item.id === saved.id) ||
          (item.trip_id === saved.trip_id &&
            item.payer_id === saved.payer_id &&
            item.payee_id === saved.payee_id),
      );
      if (index === -1) return [saved, ...current];
      const next = [...current];
      next[index] = saved;
      return next;
    });
  }

  async function handlePaid() {
    if (
      !trip ||
      !myParticipant ||
      !currentUserId ||
      currentUserId !== myParticipant.user_id ||
      !payeeId ||
      currentUserId === payeeId ||
      paymentLocked ||
      !canInitiatePayment
    ) {
      return;
    }
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    // Issue #812: settling while offline is a connection problem, not
    // a payment failure — nothing is recorded until the retry lands.
    if (db && isOffline()) {
      if (!stale()) setFeedback({
        type: "error",
        text: offlineActionMessage("نسجّل إنك دفعت"),
      });
      return;
    }
    if (trip.trip_mode === "rider_split" && boardedSeats <= 0) {
      if (!stale()) setFeedback({
        type: "error",
        text: "الحساب لسه مش جاهز لأن مفيش مقاعد اتأكد ركوبها.",
      });
      return;
    }

    // Oracle: re-read the caller's settlement row for this trip (status only).
    // Matched by (trip_id, payer_id) alone: the payee may be a previous
    // creator (leave_trip succession), and guard_settlement_insert now
    // rejects a second row for the same payer. Returns the row, or null when no
    // row is visible under RLS; throws on a read error (via requiredData).
    const reReadOwnSettlement = async (): Promise<Pick<SettlementRow, "status"> | null> => {
      if (!db) return null;
      const oracleResult = (await db
        .from("settlements")
        .select("status")
        .eq("trip_id", trip.id)
        .eq("payer_id", currentUserId)
        .limit(1)) as DbResult<Array<Pick<SettlementRow, "status">>>;
      const oracleRows = requiredData(oracleResult);
      return oracleRows[0] ?? null;
    };

    if (actionLockRef.current) return;
    const lockToken = Symbol();
    actionLockRef.current = lockToken;
    setActionPending("pay");
    setFeedback(null);
    const now = new Date().toISOString();
    const gross = myShare;
    const platformFee = platformFeeFor(gross);
    const calculationBreakdown = {
      ...shareBreakdown(trip, myParticipant, boardedSeats),
      gross_amount_egp: gross,
      platform_fee_egp: platformFee,
      net_payee_amount_egp: gross - platformFee,
      calculated_at: now,
    };

    try {
      let saved: SettlementRow;

      if (!db) {
        saved = {
          id: ownSettlement?.id ?? `preview-settlement-${Date.now()}`,
          trip_id: trip.id,
          payer_id: currentUserId,
          payee_id: payeeId,
          gross_amount_egp: gross,
          platform_fee_egp: platformFee,
          net_payee_amount_egp: gross - platformFee,
          calculation_breakdown: calculationBreakdown,
          payment_method: paymentMethod,
          payer_marked_paid_at: now,
          payee_confirmed_at: ownSettlement?.payee_confirmed_at ?? null,
          status: "payer_sent",
        };
      } else if (ownSettlement) {
        // Round 22: the update used to match by id only, so a stale client
        // could flip an already-settled row back to payer_sent (while
        // payee_confirmed_at stayed set). Guard on status like the earnings
        // confirm (R15) and verify a row actually changed.
        const update = {
          payment_method: paymentMethod,
          payer_marked_paid_at: now,
          status: "payer_sent",
        };
        let result: DbResult<Array<Pick<SettlementRow, "id">>>;
        if (ownSettlement.id) {
          result = (await db
            .from("settlements")
            .update(update)
            .eq("id", ownSettlement.id)
            .eq("status", "pending")
            .select("id")) as DbResult<Array<Pick<SettlementRow, "id">>>;
        } else {
          result = (await db
            .from("settlements")
            .update(update)
            .eq("trip_id", trip.id)
            .eq("payer_id", currentUserId)
            .eq("payee_id", ownSettlement.payee_id)
            .eq("status", "pending")
            .select("id")) as DbResult<Array<Pick<SettlementRow, "id">>>;
        }
        const updatedRows = requiredData(result);
        if (updatedRows.length === 0) {
          // صفر صفوف بلا خطأ قد يعني تغيّر الحالة، أو فشل RLS USING بعد
          // انتهاء الجلسة/تبديل الحساب (current_auth_user_id() يصبح NULL أو
          // ليس الـpayer). الصف لا يُحذف والمستخدم هو الـpayer، فاختفاؤه يثبت
          // فقدان الوصول؛ ولو بقي pending فهذا المتبقي غير المتوقع عمليًا،
          // لذلك نبقى محايدين من غير فحص للجلسة هنا.
          const oracle = await reReadOwnSettlement();
          if (!stale()) await load({ silent: true });
          if (!stale()) setFeedback({
            type: "error",
            text:
              oracle === null
                ? "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني."
                : oracle.status !== "pending"
                  ? "التسوية دي اتغيرت حالتها قبل ما يتسجل الدفع. حدّثنا الصفحة بأحدث حالة."
                  : "الدفع ما اتسجّلش. حدّث الصفحة وجرّب تاني.",
          });
          return;
        }
        const refreshedResult = (await db
          .from("settlements")
          .select("*")
          .eq("id", updatedRows[0].id)
          .single()) as DbResult<SettlementRow>;
        saved = requiredData(refreshedResult);
      } else {
        // Round 22: no unique constraint on (trip_id, payer_id, payee_id),
        // and actionPending only guards one tab — a second tab/device
        // clicking «دفعت» at the same time inserted a duplicate settlement
        // row and earnings double-counted it. Re-check right before the
        // insert; if a row already exists, refresh instead of duplicating.
        const existingResult = (await db
          .from("settlements")
          .select("id,status")
          .eq("trip_id", trip.id)
          .eq("payer_id", currentUserId)
          .limit(1)) as DbResult<Array<Pick<SettlementRow, "id" | "status">>>;
        const existingRows = requiredData(existingResult);
        if (existingRows.length > 0) {
          if (!stale()) await load({ silent: true });
          if (!stale()) setFeedback({
            type: "error",
            text: "التسوية دي اتسجلت قبل كده. حدّثنا الصفحة بأحدث حالة.",
          });
          return;
        }
        if (stale()) return;
        const result = (await db
          .from("settlements")
          .insert({
            trip_id: trip.id,
            payer_id: currentUserId,
            payee_id: payeeId,
            gross_amount_egp: gross,
            platform_fee_egp: platformFee,
            net_payee_amount_egp: gross - platformFee,
            calculation_breakdown: calculationBreakdown,
            payment_method: paymentMethod,
            payer_marked_paid_at: now,
            payee_confirmed_at: null,
            status: "payer_sent",
          })
          .select("*")
          .single()) as DbResult<SettlementRow>;
        saved = requiredData(result);
      }

      if (db && !stale()) haptic("settle");
      if (!stale()) putSettlement(saved);
      if (!stale())
        toast.success("تمام، سجّلنا إنك دفعت. استنى لحد ما مستلم الفلوس يأكد الاستلام.");
    } catch (caughtError) {
      // Data API بيرجّع انتهاك القيد الفريد بـ WRITE_CONFLICT من غير
      // SQLSTATE 23505 ومن غير duplicate/unique في الرسالة، فبنطابق الـcode
      // والرسالة — نفس النمط المعتمد في profile وvehicles (PRs رقم 24/25/26).
      const code =
        typeof caughtError === "object" &&
        caughtError !== null &&
        "code" in caughtError &&
        typeof (caughtError as { code?: unknown }).code === "string"
          ? (caughtError as { code: string }).code
          : undefined;
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : String(caughtError ?? "");
      if (
        code === "23505" ||
        code === "WRITE_CONFLICT" ||
        /duplicate|unique|conflict/i.test(message)
      ) {
        // WRITE_CONFLICT قد يكون رفض RLS وليس تكرارًا: WITH CHECK في
        // settlements_insert_payer يفشل عند انتهاء الجلسة حتى بلا صف، وفحص
        // ما قبل الإدخال لا يراه تحت RLS. نقرأ الصف أولًا؛ وجوده يؤكد التكرار،
        // وغيابه يفصل بالجلسة الحية بعدما أثبتت القراءة عمل الشبكة، وفشل
        // القراءة يبقى محايدًا.
        let oracle: Pick<SettlementRow, "status"> | null | undefined;
        try {
          oracle = await reReadOwnSettlement();
        } catch {
          oracle = undefined;
        }
        if (!stale()) await load({ silent: true });
        if (oracle) {
          if (!stale()) setFeedback({
            type: "error",
            text: "التسوية دي اتسجلت قبل كده. حدّثنا الصفحة بأحدث حالة.",
          });
        } else if (oracle === null) {
          const liveId = await getLiveSessionUserId();
          if (liveId === null || liveId !== currentUserId) {
            if (!stale()) setFeedback({
              type: "error",
              text: "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            });
          } else {
            // الجلسة حية والصف مش موجود: الخروج من المشوار في تاب تاني هو
            // السبب التالت (نمط PR #117 للتقييم في نفس الملف) — leave_trip
            // بيقلب صف المشارك لـ'cancelled'، وسياسة إدخال التسوية بتطلب
            // status من مجموعة canPay، فالـinsert بيفشل RLS وبييجي
            // WRITE_CONFLICT. صف المشارك نفسه لسه قابل للقراءة من اللي خرج
            // (سياسة القراءة user_id = current_auth_user_id())، فبنقراه
            // كـoracle: حالة برّه المجموعة معناها إن إعادة المحاولة مستحيلة.
            // على فشل القراءة بنفضل على العامة.
            let leftTrip = false;
            // db غير null هنا (مسار الـinsert بس هو اللي بيوصل للـcatch ده)،
            // بس TypeScript مش شايف التضييق فبنحرس صراحة.
            if (db) {
              try {
                const partResult = (await db
                  .from("trip_participants")
                  .select("status")
                  .eq("trip_id", trip.id)
                  .eq("user_id", currentUserId)
                  .maybeSingle()) as DbResult<{ status: string | null } | null>;
                const partStatus = partResult.data?.status ?? null;
                leftTrip =
                  partResult.error === null &&
                  partStatus !== null &&
                  !["confirmed", "arrived_meetup", "boarded", "completed"].includes(
                    partStatus,
                  );
              } catch {
                leftTrip = false;
              }
            }
            if (leftTrip) {
              if (!stale()) await load({ silent: true });
              if (!stale()) setFeedback({
                type: "error",
                text: "الدفع متاح للمشاركين في المشوار بس.",
              });
            } else {
              if (!stale()) setFeedback({
                type: "error",
                text: "الدفع ما اتسجّلش. حدّث الصفحة وجرّب تاني.",
              });
            }
          }
        } else {
          if (!stale()) setFeedback({
            type: "error",
            text: "الدفع ما اتسجّلش. حدّث الصفحة وجرّب تاني.",
          });
        }
      } else {
        if (!stale()) setFeedback({
          type: "error",
          text: "الدفع ما اتسجّلش. اتأكد من النت وجرب تاني.",
        });
      }
    } finally {
      if (actionLockRef.current === lockToken) actionLockRef.current = null;
      if (!stale()) setActionPending(null);
    }
  }

  async function submitRating() {
    if (
      !db ||
      !trip ||
      !currentUserId ||
      rating === 0 ||
      existingRating !== null
    ) {
      return;
    }
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    if (ratingLockRef.current) return;
    const lockToken = Symbol();
    ratingLockRef.current = lockToken;
    setRatingSubmitting(true);
    if (!stale()) setRatingMessage(null);
    try {
      const result = (await db
        .from("trip_ratings")
        .insert({
          trip_id: trip.id,
          rater_id: currentUserId,
          ratee_id: trip.creator_id,
          stars: rating,
        })
        .select("stars")
        .single()) as DbResult<{ stars: number }>;
      requiredData(result);
      if (!stale()) {
        setExistingRating(rating);
        // Stars render from `rating`; sync it to the submitted value so
        // the locked display can never diverge from the recorded rating.
        setRating(rating);
      }
      if (!stale())
        toast.success(`شكرًا! تقييمك ${rating} من ٥ لصاحب الرحلة اتسجّل، ومش قابل للتعديل.`);
    } catch (caughtError) {
      // Data API بيرجّع انتهاك القيد الفريد بـ WRITE_CONFLICT من غير
      // SQLSTATE 23505 ومن غير duplicate/unique في الرسالة، فبنطابق الـcode
      // والرسالة — نفس النمط المعتمد في handlePaid (PR #27) في نفس الملف.
      const code =
        typeof caughtError === "object" &&
        caughtError !== null &&
        "code" in caughtError &&
        typeof (caughtError as { code?: unknown }).code === "string"
          ? (caughtError as { code: string }).code
          : undefined;
      const message = (
        caughtError instanceof Error
          ? caughtError.message
          : typeof caughtError === "object" &&
              caughtError !== null &&
              "message" in caughtError
            ? String(
                (caughtError as { message?: unknown }).message ?? "",
              )
            : String(caughtError ?? "")
      ).toLowerCase();
      if (
        code === "23505" ||
        code === "WRITE_CONFLICT" ||
        /duplicate|unique|conflict/i.test(message)
      ) {
        // WRITE_CONFLICT ممكن يكون RLS بسبب انتهاء الجلسة أو تغيير الحساب
        // أو الخروج من المشوار، مش تقييم مكرر — فبنقرأ صف التقييم كـoracle
        // الأول قبل ما ندّعي إنه اتسجّل قبل كده (نمط PR #56).
        let rowExists = false;
        let oracleFailed = false;
        try {
          const oracleResult = (await db
            .from("trip_ratings")
            .select("stars")
            .eq("trip_id", trip.id)
            .eq("rater_id", currentUserId)) as DbResult<
            Array<{ stars: number }>
          >;
          if (oracleResult.error !== null) {
            oracleFailed = true;
          } else {
            rowExists = (oracleResult.data?.length ?? 0) > 0;
          }
        } catch {
          oracleFailed = true;
        }

        // الجلسة الحية بتتقرأ بس بعد round-trip ناجح للـoracle من غير صف
        // (قاعدة PR #52) — وعلى عكس الفرع القديم، load() مش بتتنادى هنا:
        // على انتهاء الجلسة load() بتقلب currentUserId لـnull فـcanRate
        // بيبقى false ورسالة التقييم بتختفي من الشاشة.
        let liveId: string | null = null;
        if (!oracleFailed && !rowExists) {
          liveId = await getLiveSessionUserId();
        }

        const outcome = classifyRatingDuplicateOutcome({
          rowExists,
          oracleFailed,
          liveId,
          mountId: currentUserId,
        });
        switch (outcome) {
          case "duplicate":
            if (!stale()) await load({ silent: true });
            if (!stale()) setRatingMessage("انت قيّمت صاحب الرحلة قبل كده، والتقييم مش قابل للتعديل.");
            break;
          case "session":
            if (!stale()) setRatingMessage(
              "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            );
            break;
          case "generic": {
            // الخروج من المشوار هو السبب التالت اللي التعليق فوق سمّاه:
            // leave_trip بيقلب صف المشارك لـ'cancelled'، وسياسة إدخال
            // التقييم بتطلب status من مجموعة canRate — فالتقييم بيفشل RLS
            // وبييجي WRITE_CONFLICT، والـoracle بتاع التقييم مش بيلاقي صف.
            // صف المشارك نفسه لسه قابل للقراءة من اللي خرج (سياسة القراءة
            // user_id = current_auth_user_id())، فبنقراه كـoracle: حالة
            // برّه مجموعة canRate معناها إن إعادة المحاولة مستحيلة، فبنعرض
            // رسالة الأهلية الموجودة في الملف وبنحدّث الحالة بـload().
            // الـoracle ده بيشتغل بس لما oracle التقييم نجح (liveId
            // اتقرأ والجلسة حية) — على فشل الشبكة بنفضل على العامة.
            let leftTrip = false;
            let oraclePartStatus: string | null = null;
            if (!oracleFailed) {
              try {
                const partResult = (await db
                  .from("trip_participants")
                  .select("status")
                  .eq("trip_id", trip.id)
                  .eq("user_id", currentUserId)
                  .maybeSingle()) as DbResult<{ status: string | null } | null>;
                const partStatus = partResult.data?.status ?? null;
                leftTrip =
                  partResult.error === null &&
                  partStatus !== null &&
                  !["boarded", "completed"].includes(partStatus);
                oraclePartStatus = partStatus;
              } catch {
                leftTrip = false;
              }
            }
            if (leftTrip) {
              if (!stale()) await load({ silent: true });
              if (!stale()) setRatingMessage(
                oraclePartStatus === "confirmed" ||
                  oraclePartStatus === "arrived_meetup"
                  ? "التقييم بيفتح بعد ما تأكّد ركوبك برقم الركوب مع الكابتن."
                  : "التقييم متاح بس للركّاب اللي أكّدوا ركوبهم في المشوار ده.",
              );
            } else {
              if (!stale()) setRatingMessage("مقدرناش نسجّل تقييمك. جرّب تاني.");
            }
            break;
          }
        }
      } else {
        if (!stale()) setRatingMessage("مقدرناش نسجّل تقييمك. جرّب تاني.");
      }
    } finally {
      if (ratingLockRef.current === lockToken) ratingLockRef.current = null;
      if (!stale()) setRatingSubmitting(false);
    }
  }

  async function handleReceived(settlement: SettlementRow) {
    if (
      !currentUserId ||
      currentUserId !== settlement.payee_id ||
      !canConfirmSettlement(settlement, currentUserId)
    ) {
      return;
    }

    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    // Issue #812: confirming receipt while offline is a connection
    // problem, not a settlement failure.
    if (db && isOffline()) {
      if (!stale()) setFeedback({
        type: "error",
        text: offlineActionMessage("نأكد استلام الفلوس"),
      });
      return;
    }
    if (actionLockRef.current) return;
    const lockToken = Symbol();
    actionLockRef.current = lockToken;
    const pendingKey = `receive-${settlement.id ?? settlement.payer_id}`;
    setActionPending(pendingKey);
    setFeedback(null);
    const now = new Date().toISOString();

    try {
      let saved: SettlementRow;
      if (!db) {
        saved = {
          ...settlement,
          payee_confirmed_at: now,
          status: "settled",
          dispute_reason: null,
          disputed_by: null,
          disputed_at: null,
          dispute_from_status: null,
          updated_at: now,
        };
      } else {
        // Round 22: the confirm used to match by id only, so confirming an
        // already-settled row (second tab, or confirmed from /driver/earnings)
        // silently "succeeded", and a disputed/waived row could flip to
        // settled. Same status guard + 0-row check as the earnings confirm
        // (R15).
        const update = { payee_confirmed_at: now, status: "settled" };
        let result: DbResult<Array<Pick<SettlementRow, "id">>>;
        if (settlement.id) {
          result = (await db
            .from("settlements")
            .update(update)
            .eq("id", settlement.id)
            .in("status", ["payer_sent", "disputed"])
            .select("id")) as DbResult<Array<Pick<SettlementRow, "id">>>;
        } else {
          result = (await db
            .from("settlements")
            .update(update)
            .eq("trip_id", settlement.trip_id)
            .eq("payer_id", settlement.payer_id)
            .eq("payee_id", settlement.payee_id)
            .in("status", ["payer_sent", "disputed"])
            .select("id")) as DbResult<Array<Pick<SettlementRow, "id">>>;
        }
        const updatedRows = requiredData(result);
        if (updatedRows.length === 0) {
          // 0 rows, no error: the update matched nothing. That happens
          // both when the settlement was genuinely confirmed / changed
          // status (second tab, or confirmed from /driver/earnings) AND
          // when the RLS USING clause failed — session expired / account
          // switched, so current_auth_user_id() is NULL / not the payee.
          // The old message always claimed "already confirmed", which
          // lies in the second case. Re-read the row (status only) as
          // the oracle: a visible status change proves the first case;
          // an unreadable row proves the caller lost RLS access
          // (settlements are never deleted); a still-payer_sent row is
          // the unreachable-in-practice remainder, so stay neutral.
          // No session check here (getSessionUser() returns null on any
          // error, incl. network — it would misclassify network failures
          // as session expiry). A re-read failure throws into the catch
          // below, which shows the honest generic retry message.
          let reReadResult: DbResult<Array<Pick<SettlementRow, "status">>>;
          if (settlement.id) {
            reReadResult = (await db
              .from("settlements")
              .select("status")
              .eq("id", settlement.id)) as DbResult<
              Array<Pick<SettlementRow, "status">>
            >;
          } else {
            reReadResult = (await db
              .from("settlements")
              .select("status")
              .eq("trip_id", settlement.trip_id)
              .eq("payer_id", settlement.payer_id)
              .eq("payee_id", settlement.payee_id)) as DbResult<
              Array<Pick<SettlementRow, "status">>
            >;
          }
          const reReadRows = requiredData(reReadResult);
          const feedbackText =
            reReadRows.length === 0
              ? "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني."
              : reReadRows[0]?.status !== "payer_sent" &&
                  reReadRows[0]?.status !== "disputed"
                ? "التسوية دي اتأكدت قبل كده أو اتغيرت حالتها. حدّث الصفحة."
                : "مقدرناش نأكد الاستلام. حدّث الصفحة وجرّب تاني.";
          if (!stale()) await load({ silent: true });
          if (!stale()) setFeedback({
            type: "error",
            text: feedbackText,
          });
          return;
        }
        saved = {
          ...settlement,
          payee_confirmed_at: now,
          status: "settled",
          dispute_reason: null,
          disputed_by: null,
          disputed_at: null,
          dispute_from_status: null,
          updated_at: now,
        };
      }

      if (db && !stale()) haptic("settle");
      if (!stale()) putSettlement(saved);
      if (!stale()) toast.success("تمام، تأكد الاستلام والتسوية دي اتقفلت.");
    } catch {
      if (!stale()) setFeedback({
        type: "error",
        text: "تأكيد الاستلام ما اتسجّلش. جرّب كمان مرة.",
      });
    } finally {
      if (actionLockRef.current === lockToken) actionLockRef.current = null;
      if (!stale()) setActionPending(null);
    }
  }


  // Issue #933: dispute open / withdraw / waive share one guarded
  // update path (same pattern as handleReceived): match on the
  // expected current statuses, verify a row changed, re-read the
  // authoritative row. The DB guard server-stamps dispute metadata
  // and forces platform_fee_egp = 0; notifications to the other
  // party are written by the settlements_notify_dispute trigger.
  async function applySettlementUpdate(args: {
    settlement: SettlementRow;
    update: Record<string, unknown>;
    fromStatuses: SettlementStatus[];
    pendingKey: string;
    successText: string;
    localSaved: SettlementRow;
  }) {
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    if (actionLockRef.current) return;
    const lockToken = Symbol();
    actionLockRef.current = lockToken;
    setActionPending(args.pendingKey);
    setFeedback(null);
    try {
      let saved: SettlementRow;
      if (!db) {
        saved = args.localSaved;
      } else {
        let result: DbResult<Array<Pick<SettlementRow, "id">>>;
        if (args.settlement.id) {
          result = (await db
            .from("settlements")
            .update(args.update)
            .eq("id", args.settlement.id)
            .in("status", args.fromStatuses)
            .select("id")) as DbResult<Array<Pick<SettlementRow, "id">>>;
        } else {
          result = (await db
            .from("settlements")
            .update(args.update)
            .eq("trip_id", args.settlement.trip_id)
            .eq("payer_id", args.settlement.payer_id)
            .eq("payee_id", args.settlement.payee_id)
            .in("status", args.fromStatuses)
            .select("id")) as DbResult<Array<Pick<SettlementRow, "id">>>;
        }
        const updatedRows = requiredData(result);
        if (updatedRows.length === 0) {
          if (!stale()) await load({ silent: true });
          if (!stale())
            setFeedback({
              type: "error",
              text: "حالة التسوية اتغيّرت قبل ما يتسجّل الإجراء. حدّثنا الصفحة بأحدث حالة.",
            });
          return;
        }
        const refreshedResult = (await db
          .from("settlements")
          .select("*")
          .eq("id", updatedRows[0].id)
          .single()) as DbResult<SettlementRow>;
        saved = requiredData(refreshedResult);
      }
      if (!stale()) putSettlement(saved);
      if (!stale()) {
        setDisputeOpenKey(null);
        setDisputeReason("");
        setWaiveConfirmKey(null);
        toast.success(args.successText);
      }
    } catch {
      if (!stale())
        setFeedback({
          type: "error",
          text: "الإجراء ما اتسجّلش. اتأكد من النت وجرّب تاني.",
        });
    } finally {
      if (actionLockRef.current === lockToken) actionLockRef.current = null;
      if (!stale()) setActionPending(null);
    }
  }

  async function handleDispute(settlement: SettlementRow) {
    if (!canDisputeSettlement(settlement, currentUserId)) return;
    const now = new Date().toISOString();
    const reason = normalizeDisputeReason(disputeReason);
    await applySettlementUpdate({
      settlement,
      update: { status: "disputed", dispute_reason: reason },
      fromStatuses: ["pending", "payer_sent"],
      pendingKey: `dispute-${settlement.id ?? settlement.payer_id}`,
      successText: "اتسجّلت المشكلة، وبعتناها للطرف التاني.",
      localSaved: {
        ...settlement,
        status: "disputed",
        dispute_reason: reason,
        disputed_by: currentUserId,
        disputed_at: now,
        dispute_from_status: settlement.status,
        updated_at: now,
      },
    });
  }

  // Payer disputing before any settlement row exists: insert the row
  // directly as disputed (guard server-computes the amount, stamps
  // dispute metadata, keeps platform_fee_egp = 0).
  async function handleDisputeNew() {
    if (
      !trip ||
      !myParticipant ||
      !currentUserId ||
      !payeeId ||
      currentUserId === payeeId ||
      ownSettlement ||
      !canInitiatePayment
    ) {
      return;
    }
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    if (actionLockRef.current) return;
    const lockToken = Symbol();
    actionLockRef.current = lockToken;
    setActionPending("dispute-own-new");
    setFeedback(null);
    const now = new Date().toISOString();
    const reason = normalizeDisputeReason(disputeReason);
    try {
      let saved: SettlementRow;
      if (!db) {
        saved = {
          id: "preview-settlement-dispute",
          trip_id: trip.id,
          payer_id: currentUserId,
          payee_id: payeeId,
          gross_amount_egp: myShare,
          platform_fee_egp: 0,
          net_payee_amount_egp: myShare,
          calculation_breakdown: shareBreakdown(trip, myParticipant, boardedSeats),
          payment_method: "cash",
          payer_marked_paid_at: null,
          payee_confirmed_at: null,
          status: "disputed",
          dispute_reason: reason,
          disputed_by: currentUserId,
          disputed_at: now,
          dispute_from_status: "pending",
          updated_at: now,
        };
      } else {
        const existingResult = (await db
          .from("settlements")
          .select("id,status")
          .eq("trip_id", trip.id)
          .eq("payer_id", currentUserId)
          .limit(1)) as DbResult<Array<Pick<SettlementRow, "id" | "status">>>;
        if (requiredData(existingResult).length > 0) {
          if (!stale()) await load({ silent: true });
          if (!stale())
            setFeedback({
              type: "error",
              text: "التسوية دي اتسجلت قبل كده. حدّثنا الصفحة بأحدث حالة.",
            });
          return;
        }
        if (stale()) return;
        const result = (await db
          .from("settlements")
          .insert({
            trip_id: trip.id,
            payer_id: currentUserId,
            payee_id: payeeId,
            gross_amount_egp: myShare,
            platform_fee_egp: 0,
            net_payee_amount_egp: myShare,
            calculation_breakdown: shareBreakdown(
              trip,
              myParticipant,
              boardedSeats,
            ),
            payment_method: "cash",
            payer_marked_paid_at: null,
            payee_confirmed_at: null,
            status: "disputed",
            dispute_reason: reason,
          })
          .select("*")
          .single()) as DbResult<SettlementRow>;
        saved = requiredData(result);
      }
      if (!stale()) putSettlement(saved);
      if (!stale()) {
        setDisputeOpenKey(null);
        setDisputeReason("");
        toast.success("اتسجّلت المشكلة، وبعتناها للطرف التاني.");
      }
    } catch {
      if (!stale())
        setFeedback({
          type: "error",
          text: "المشكلة ما اتسجّلتش. اتأكد من النت وجرّب تاني.",
        });
    } finally {
      if (actionLockRef.current === lockToken) actionLockRef.current = null;
      if (!stale()) setActionPending(null);
    }
  }

  async function handleWithdrawDispute(settlement: SettlementRow) {
    if (!canWithdrawDispute(settlement, currentUserId)) return;
    const now = new Date().toISOString();
    const target = disputeWithdrawTarget(settlement);
    await applySettlementUpdate({
      settlement,
      update: { status: target },
      fromStatuses: ["disputed"],
      pendingKey: `withdraw-${settlement.id ?? settlement.payer_id}`,
      successText: "سحبت المشكلة، والحساب رجع زي ما كان.",
      localSaved: {
        ...settlement,
        status: target,
        dispute_reason: null,
        disputed_by: null,
        disputed_at: null,
        dispute_from_status: null,
        updated_at: now,
      },
    });
  }

  async function handleWaive(settlement: SettlementRow) {
    if (!canWaiveSettlement(settlement, currentUserId)) return;
    const now = new Date().toISOString();
    await applySettlementUpdate({
      settlement,
      update: { status: "waived" },
      fromStatuses: ["pending", "payer_sent", "disputed"],
      pendingKey: `waive-${settlement.id ?? settlement.payer_id}`,
      successText: "تمام، المبلغ اتعفى منه والحساب اتقفل.",
      localSaved: {
        ...settlement,
        status: "waived",
        dispute_reason: null,
        disputed_by: null,
        disputed_at: null,
        dispute_from_status: null,
        updated_at: now,
      },
    });
  }

  if (loading && !trip) {
    // Same geometry as the route skeleton (#1391) and the loaded
    // screen (max-w-4xl space-y-5 px-4 py-6 sm:py-10) so route
    // skeleton -> internal loading -> content holds one shape.
    return (
      <main
        dir="rtl"
        role="status"
        aria-live="polite"
        aria-label="بنجهّز ملخص المشوار…"
        className="min-h-full bg-[var(--fs-bg)] text-[var(--fs-text)]"
      >
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:py-10">
          {isPreview && <PreviewNotice />}
          <div aria-hidden="true" className="space-y-5">
            <div>
              <div className="fs-skeleton h-11 w-28 !rounded-full" />
              <div className="fs-skeleton mt-3 h-9 w-44" />
              <div className="fs-skeleton mt-1 h-5 w-full max-w-xl" />
              <div className="fs-skeleton mt-1 h-5 w-2/3 max-w-xl" />
            </div>
            <div className={CARD}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="fs-skeleton h-5 w-24" />
                  <div className="fs-skeleton mt-1 h-7 w-36" />
                </div>
                <div>
                  <div className="fs-skeleton h-4 w-20" />
                  <div className="fs-skeleton mt-1 h-5 w-32" />
                </div>
              </div>
              <div className="fs-skeleton mt-5 h-14 w-full !rounded-2xl" />
              <div className="mt-5 divide-y divide-[var(--fs-border-subtle)]">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center justify-between gap-3 py-4">
                    <div className="fs-skeleton h-5 w-32" />
                    <div className="fs-skeleton h-5 w-20" />
                  </div>
                ))}
              </div>
            </div>
            <div className={CARD}>
              <div className="fs-skeleton h-7 w-40" />
              <div className="fs-skeleton mt-4 h-5 w-full" />
              <div className="fs-skeleton mt-1 h-5 w-3/4" />
              <div className="fs-skeleton mt-4 h-[52px] w-full !rounded-2xl" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (!trip) {
    return (
      <main dir="rtl" className="min-h-full bg-[var(--fs-bg)] text-[var(--fs-text)]">
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:py-10">
          {isPreview && <PreviewNotice />}
          <div className={`${CARD} space-y-4 text-center`}>
            <p role="alert">{loadError ?? "ملخص المشوار ده مش متاح."}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="min-h-[44px] rounded-xl bg-[var(--fs-brand)] px-5 py-2.5 font-bold text-[var(--fs-on-brand)]"
            >
              جرّب تاني
            </button>
          </div>
        </div>
      </main>
    );
  }

  // Taha 2026-12-20: student ride-split groups settle with Uber
  // themselves — no fare calculator, no rating prompt. The summary
  // (cash per seat + driver ratings) is driver-carpool only.
  if (trip.trip_mode !== "driver_carpool" && !isPreview) {
    return (
      <main dir="rtl" className="min-h-full bg-[var(--fs-bg)] text-[var(--fs-text)]">
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:py-10">
          <div className={`${CARD} space-y-4 text-center`}>
            <p className="text-lg font-black">المشوار خلص، الحمد لله على السلامة</p>
            <p className="text-sm leading-6 text-[var(--fs-text-muted)]">
              حساب الأجرة بينكم وبين بعض على طول — التطبيق جمعكم بس.
            </p>
            <Link
              href="/home"
              className="inline-flex min-h-[48px] items-center justify-center rounded-2xl bg-[var(--fs-brand)] px-6 font-bold text-[var(--fs-on-brand)]"
            >
              ارجع للرئيسية
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main dir="rtl" className="min-h-full bg-[var(--fs-bg)] text-[var(--fs-text)]">
      <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:py-10">
        {isPreview && <PreviewNotice />}

        <header>
          <Link
            href="/trips/mine"
            className="inline-flex min-h-[44px] items-center text-sm font-bold text-[var(--fs-success-text)] hover:underline"
          >
            → رجوع لرحلاتي
          </Link>
          <h1 className="mt-3 text-2xl font-black sm:text-3xl">حساب المشوار</h1>
          <p className="mt-1 text-sm leading-6 text-[var(--fs-text-muted)]">
            {trip.destination_label || "وجهة المشوار غير محددة"} — كل واحد يعرف عليه كام،
            والدفع واستلامه متسجّلين في مكان واحد.
          </p>
        </header>

        {loadError && (
          <div role="alert" className="rounded-2xl bg-[var(--fs-c-danger-bg)] px-4 py-3 text-sm text-[var(--fs-danger)]">
            {loadError}
          </div>
        )}

        {feedback && (
          <div
            role="alert"
            className="rounded-2xl bg-[var(--fs-c-danger-bg)] px-4 py-3 text-sm font-medium text-[var(--fs-danger)]"
          >
            {feedback.text}
          </div>
        )}

        <section className={CARD} aria-labelledby="summary-account-type">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm text-[var(--fs-text-muted)]">نوع الحساب</p>
              <h2 id="summary-account-type" className="mt-1 text-lg font-black">
                {trip.trip_mode === "driver_carpool"
                  ? "مقاعد مع كابتن"
                  : "مشوار تقاسم"}
              </h2>
            </div>
            <div className="text-left">
              <p className="text-xs text-[var(--fs-text-muted)]">معاد الخروج</p>
              <p className="mt-1 text-sm font-bold"><time dateTime={trip.departure_window_start ?? undefined}>{dateTime(trip.departure_window_start, true)}</time></p>
            </div>
          </div>

          <div className="mt-5 rounded-2xl bg-[var(--fs-success-bg)] p-4 text-sm leading-7 text-[var(--fs-success-text)]">
            {trip.trip_mode === "driver_carpool" ? (
              <>
                حساب كل راكب = عدد المقاعد المحجوزة ×{" "}
                <strong>{money(trip.price_per_seat_egp)}</strong> للمقعد.
              </>
            ) : (
              <>
                دي مجموعة تقاسم: اتجمعتوا في اللوبي، اتكلمتوا، واخترتوا نقطة
                التجمع مع بعض. ترتيب المواصلات والحساب بينكم بيتم بينكم بره
                التطبيق.
              </>
            )}
          </div>

          <div className="mt-5 divide-y divide-[var(--fs-border-subtle)]">
            {participantShares.length === 0 ? (
              <p className="py-4 text-sm text-[var(--fs-text-muted)]">مفيش ركّاب ظاهرين في الملخص ده.</p>
            ) : (
              participantShares.map(({ participant, share }) => (
                <div
                  key={participant.id ?? participant.user_id}
                  className="flex items-center justify-between gap-3 py-4"
                >
                  <div>
                    <p className="font-bold">
                      {nameOf(participant.user_id)}
                      {participant.user_id === currentUserId && (
                        <span className="mr-2 rounded-full bg-[var(--fs-success-bg)] px-2 py-0.5 text-xs text-[var(--fs-success-text)]">
                          حسابك
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-xs text-[var(--fs-text-muted)]">
                      {seatsOf(participant) === 0
                        ? "من غير مقاعد محجوزة"
                        : seatsOf(participant) === 1
                          ? "مقعد واحد"
                          : seatsOf(participant) === 2
                            ? "مقعدين"
                            : seatsOf(participant) <= 10
                              ? `${seatsOf(participant)} مقاعد`
                              : `${seatsOf(participant)} مقعد`}
                      {participant.user_id === trip.creator_id ? " • منظّم المشوار" : ""}
                    </p>
                  </div>
                  {trip.trip_mode === "driver_carpool" ? (
                    <p className="whitespace-nowrap text-lg font-black tabular-nums">{money(share)}</p>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </section>

        {!currentUserId && (
          <section aria-label="ملخص للقراءة فقط" className="rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] p-4 text-sm leading-6 text-[var(--fs-text-muted)]">
            بنعرض الملخص للقراءة بس لأننا مش قادرين نحدّد حسابك. سجّل دخول وافتح الصفحة
            تاني عشان تقدر تسجّل الدفع أو تؤكد الاستلام.
          </section>
        )}

        {trip.trip_mode === "driver_carpool" &&
          canPay &&
          (!unboardedAfterCompletion || paymentLocked) && (
          <section className={CARD} aria-labelledby="summary-pay-share">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="summary-pay-share" className="text-xl font-black">ادفع نصيبك</h2>
                <p className="mt-1 text-sm text-[var(--fs-text-muted)]">المستلم: {nameOf(payeeId)}</p>
              </div>
              <p className="text-2xl font-black tabular-nums text-[var(--fs-success-text)]">{money(myShare)}</p>
            </div>

            <fieldset className="mt-5">
              <legend className="mb-3 text-sm font-bold">{PAYMENT_METHODS.length > 1 ? "اختار طريقة الدفع" : "طريقة الدفع المتاحة"}</legend>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_METHODS.map((method) => (
                  <button
                    key={method.id}
                    type="button"
                    aria-pressed={paymentMethod === method.id}
                    disabled={paymentLocked || actionPending !== null}
                    onClick={() => setPaymentMethod(method.id)}
                    className={`rounded-2xl border px-3 py-3 text-sm font-bold transition disabled:opacity-50 ${
                      paymentMethod === method.id
                        ? "border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]"
                        : "border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] text-[var(--fs-text)] hover:bg-[var(--fs-surface-2)]"
                    }`}
                  >
                    {method.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="mt-4 space-y-3">
              {paymentMethod === "cash" && (
                <p className="rounded-2xl bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text-muted)]">
                  ادفع المبلغ كاش لمستلم الفلوس، وبعد ما تخلّص دوس «دفعت».
                </p>
              )}

            </div>

            <div className="mt-5">
              {ownSettlement?.status === "settled" ? (
                <p className="rounded-2xl bg-[var(--fs-success-bg)] p-4 text-center font-bold text-[var(--fs-success-text)]">
                  الفلوس اتأكد استلامها والحساب اتقفل ✓
                </p>
              ) : ownSettlement?.status === "waived" ? (
                <p className="rounded-2xl bg-[var(--fs-success-bg)] p-4 text-center font-bold text-[var(--fs-success-text)]">
                  المبلغ اتعفى منه والحساب اتقفل ✓
                </p>
              ) : ownSettlement?.status === "disputed" ? (
                <p role="status" className="rounded-2xl bg-[var(--fs-amber-bg)] p-4 text-center text-sm font-bold text-[var(--fs-amber-text)]">
                  فيه مشكلة في الدفع — شوف تفاصيلها وحلّها من قسم المدفوعات تحت.
                </p>
              ) : ownSettlement?.status === "payer_sent" ? (
                <p className="rounded-2xl bg-[var(--fs-surface-2)] p-4 text-center text-sm font-bold text-[var(--fs-info)]">
                  تسجيل الدفع تم — مستني تأكيد الاستلام.
                </p>
              ) : !canInitiatePayment ? null : (
                <button
                  type="button"
                  aria-label={`دفعت ${money(myShare)} كاش إلى ${nameOf(payeeId)}`}
                  onClick={() => void handlePaid()}
                  disabled={actionPending !== null}
                  aria-busy={actionPending === "pay" || undefined}
                  className="w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-3.5 font-black text-[var(--fs-on-brand)] hover:bg-[var(--fs-brand-hover)] disabled:opacity-60"
                >
                  {actionPending === "pay" ? "ثواني، بنسجّل…" : "دفعت"}
                </button>
              )}
              {!ownSettlement && canInitiatePayment && (
                <div className="mt-3">
                  {disputeOpenKey === "own-new" ? (
                    <div className="space-y-2 rounded-2xl border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4">
                      <label htmlFor="dispute-reason-own-new" className="block text-sm font-bold text-[var(--fs-amber-text)]">
                        إيه المشكلة؟ (اختياري)
                      </label>
                      <textarea
                        id="dispute-reason-own-new"
                        value={disputeReason}
                        onChange={(event) =>
                          // Cap by code points (DB char_length <=
                          // 280), not maxLength's UTF-16 units.
                          // Leave IME composition alone; capped on
                          // composition end below.
                          setDisputeReason(
                            (event.nativeEvent as InputEvent).isComposing
                              ? event.target.value
                              : capCodePoints(
                                  event.target.value,
                                  DISPUTE_REASON_MAX,
                                ),
                          )
                        }
                        onCompositionEnd={(event) =>
                          setDisputeReason(
                            capCodePoints(
                              event.currentTarget.value,
                              DISPUTE_REASON_MAX,
                            ),
                          )
                        }
                        rows={2}
                        className="w-full rounded-xl border border-[var(--fs-amber-border)] bg-[var(--fs-surface-1)] px-3 py-2 text-sm text-[var(--fs-text)] placeholder:text-[var(--fs-text-muted)]"
                        placeholder="مثال: المبلغ مش مظبوط"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDisputeNew()}
                          disabled={actionPending !== null}
                          aria-busy={actionPending === "dispute-own-new" || undefined}
                          className="min-h-[44px] rounded-xl bg-[var(--fs-brand)] px-4 py-2.5 text-sm font-bold text-[var(--fs-on-brand)] hover:bg-[var(--fs-brand-hover)] disabled:opacity-60"
                        >
                          {actionPending === "dispute-own-new" ? "بنسجّل…" : "ابعت المشكلة"}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setDisputeOpenKey(null); setDisputeReason(""); }}
                          disabled={actionPending !== null}
                          className="min-h-[44px] rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-1)] px-4 py-2.5 text-sm font-bold text-[var(--fs-text)] disabled:opacity-60"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setDisputeOpenKey("own-new"); setDisputeReason(""); }}
                      disabled={actionPending !== null}
                      className="min-h-[44px] w-full rounded-xl border border-[var(--fs-amber-border)] bg-[var(--fs-surface-1)] px-4 py-2.5 text-sm font-bold text-[var(--fs-amber-text)] hover:bg-[var(--fs-amber-bg)] disabled:opacity-60"
                    >
                      فيه مشكلة في الدفع
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {trip.trip_mode === "driver_carpool" && isPayee && (
          <section className="rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-5 text-sm leading-6 text-[var(--fs-text)]" aria-labelledby="summary-payee">
            <h2 id="summary-payee" className="font-black">إنت مستلم فلوس المشوار</h2>
            <p className="mt-1">
              راجع كل عملية تحت، ودوس «استلمت» بس بعد ما تتأكد إن المبلغ وصلك فعلًا.
            </p>
          </section>
        )}

        {trip.trip_mode === "driver_carpool" && (
        <section className={CARD} aria-labelledby="summary-settlements">
          <h2 id="summary-settlements" className="text-xl font-black">المدفوعات والتسويات</h2>
          <div className="mt-4 space-y-3">
            {settlements.length === 0 ? (
              <p className="rounded-2xl bg-[var(--fs-surface-2)] p-4 text-sm text-[var(--fs-text-muted)]">
                لسه مفيش مدفوعات اتسجّلت للمشوار ده.
              </p>
            ) : (
              settlements.map((settlement) => {
                const key =
                  settlement.id ??
                  `${settlement.payer_id}-${settlement.payee_id}-${settlement.status}`;
                const pendingKey = `receive-${settlement.id ?? settlement.payer_id}`;
                const disputeKey = settlement.id ?? settlement.payer_id;
                // Issue #933: confirm also resolves a dispute; either
                // party may dispute pending/payer_sent; the disputer
                // may withdraw; the payee may waive. The DB guard is
                // the authority — helpers only gate the buttons.
                const canConfirm = canConfirmSettlement(settlement, currentUserId);
                const canDispute = canDisputeSettlement(settlement, currentUserId);
                const canWithdraw = canWithdrawDispute(settlement, currentUserId);
                const canWaive = canWaiveSettlement(settlement, currentUserId);
                const receipt = settlementReceipt(settlement.calculation_breakdown);

                return (
                  <article key={key} className="rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-bold">
                          {nameOf(settlement.payer_id)} يدفع إلى{" "}
                          {nameOf(settlement.payee_id)}
                        </p>
                        <p className="mt-1 text-xs text-[var(--fs-text-muted)]">
                          {paymentMethodLabel(settlement.payment_method)} •{" "}
                          {settlementStatusLabel(settlement.status)}
                        </p>
                      </div>
                      <p className="text-lg font-black tabular-nums">{money(settlement.gross_amount_egp)}</p>
                    </div>

                    <dl className="mt-3 grid gap-2 text-xs text-[var(--fs-text-muted)] sm:grid-cols-2">
                      {receipt && (
                        <div>
                          <dt className="inline">الحساب: </dt>
                          <dd className="inline font-bold text-[var(--fs-text)]">
                            {receipt.seats} مقعد × {money(receipt.pricePerSeatEgp)} ={" "}
                            {money(receipt.grossEgp)}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt className="inline">السائق بياخد المبلغ كامل: </dt>
                        <dd className="inline font-bold text-[var(--fs-text)]">
                          {money(settlement.gross_amount_egp)} — من غير أي عمولة
                        </dd>
                      </div>
                      <div>
                        <dt className="inline">الحالة: </dt>
                        <dd className="inline font-bold text-[var(--fs-text)]">
                          {settlementStatusLabel(settlement.status)}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline">تسجيل الدفع: </dt>
                        <dd className="inline"><time dateTime={settlement.payer_marked_paid_at ?? undefined}>{dateTime(settlement.payer_marked_paid_at)}</time></dd>
                      </div>
                      <div>
                        <dt className="inline">تأكيد الاستلام: </dt>
                        <dd className="inline"><time dateTime={settlement.payee_confirmed_at ?? undefined}>{dateTime(settlement.payee_confirmed_at)}</time></dd>
                      </div>
                    </dl>

                    {settlement.status === "disputed" && (
                      <div role="status" className="mt-3 rounded-2xl border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4 text-sm leading-6 text-[var(--fs-amber-text)]">
                        <p className="font-black">فيه مشكلة في الدفع</p>
                        <p className="mt-1">
                          {settlement.disputed_by
                            ? settlement.disputed_by === currentUserId
                              ? "إنت اللي فتحت المشكلة دي."
                              : "الطرف التاني فتح المشكلة دي."
                            : "المشكلة دي مفتوحة على الحساب."}
                          {settlement.disputed_at && (
                            <> اتفتحت <time dateTime={settlement.disputed_at}>{dateTime(settlement.disputed_at)}</time>.</>
                          )}
                        </p>
                        {settlement.dispute_reason && (
                          <p className="mt-1">السبب: {settlement.dispute_reason}</p>
                        )}
                        <p className="mt-1 text-xs">
                          الحل: مستلم الفلوس يأكد الاستلام، أو اللي فتح المشكلة يسحبها، أو المستلم يعفي من المبلغ.
                        </p>
                      </div>
                    )}

                    {(canConfirm || canDispute || canWithdraw || canWaive) && (
                      <div className="mt-4 space-y-3">
                        <div className="flex flex-wrap gap-2">
                          {canConfirm && (
                            <button
                              type="button"
                              aria-label={`استلمت ${money(settlement.gross_amount_egp)} من ${nameOf(settlement.payer_id)}`}
                              onClick={() => void handleReceived(settlement)}
                              disabled={actionPending !== null}
                              aria-busy={actionPending === pendingKey || undefined}
                              className="min-h-[44px] rounded-xl bg-[var(--fs-brand)] px-4 py-2.5 text-sm font-bold text-[var(--fs-on-brand)] hover:bg-[var(--fs-brand-hover)] disabled:opacity-60"
                            >
                              {actionPending === pendingKey ? "بنأكد…" : "استلمت"}
                            </button>
                          )}
                          {canWithdraw && (
                            <button
                              type="button"
                              onClick={() => void handleWithdrawDispute(settlement)}
                              disabled={actionPending !== null}
                              aria-busy={actionPending === `withdraw-${disputeKey}` || undefined}
                              className="min-h-[44px] rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-1)] px-4 py-2.5 text-sm font-bold text-[var(--fs-text)] hover:bg-[var(--fs-surface-2)] disabled:opacity-60"
                            >
                              {actionPending === `withdraw-${disputeKey}` ? "بنسحب…" : "اسحب المشكلة"}
                            </button>
                          )}
                          {canDispute && disputeOpenKey !== disputeKey && (
                            <button
                              type="button"
                              onClick={() => { setDisputeOpenKey(disputeKey); setDisputeReason(""); }}
                              disabled={actionPending !== null}
                              className="min-h-[44px] rounded-xl border border-[var(--fs-amber-border)] bg-[var(--fs-surface-1)] px-4 py-2.5 text-sm font-bold text-[var(--fs-amber-text)] hover:bg-[var(--fs-amber-bg)] disabled:opacity-60"
                            >
                              فيه مشكلة في الدفع
                            </button>
                          )}
                          {canWaive && waiveConfirmKey !== disputeKey && (
                            <button
                              type="button"
                              onClick={() => setWaiveConfirmKey(disputeKey)}
                              disabled={actionPending !== null}
                              className="min-h-[44px] rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-1)] px-4 py-2.5 text-sm font-bold text-[var(--fs-text)] hover:bg-[var(--fs-surface-2)] disabled:opacity-60"
                            >
                              اعفي من المبلغ
                            </button>
                          )}
                        </div>
                        {canWaive && waiveConfirmKey === disputeKey && (
                          <div className="space-y-2 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4 text-sm">
                            <p className="font-bold">متأكد؟ الإعفاء بيقفل الحساب ومش قابل للتراجع.</p>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => void handleWaive(settlement)}
                                disabled={actionPending !== null}
                                aria-busy={actionPending === `waive-${disputeKey}` || undefined}
                                className="min-h-[44px] rounded-xl bg-[var(--fs-brand)] px-4 py-2.5 text-sm font-bold text-[var(--fs-on-brand)] disabled:opacity-60"
                              >
                                {actionPending === `waive-${disputeKey}` ? "بنعفي…" : "أيوه، اعفي من المبلغ"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setWaiveConfirmKey(null)}
                                disabled={actionPending !== null}
                                className="min-h-[44px] rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-1)] px-4 py-2.5 text-sm font-bold text-[var(--fs-text)] disabled:opacity-60"
                              >
                                إلغاء
                              </button>
                            </div>
                          </div>
                        )}
                        {canDispute && disputeOpenKey === disputeKey && (
                          <div className="space-y-2 rounded-2xl border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4">
                            <label htmlFor={`dispute-reason-${disputeKey}`} className="block text-sm font-bold text-[var(--fs-amber-text)]">
                              إيه المشكلة؟ (اختياري)
                            </label>
                            <textarea
                              id={`dispute-reason-${disputeKey}`}
                              value={disputeReason}
                              onChange={(event) =>
                                // Cap by code points (DB
                                // char_length <= 280), not
                                // maxLength's UTF-16 units. Leave
                                // IME composition alone; capped on
                                // composition end below.
                                setDisputeReason(
                                  (event.nativeEvent as InputEvent)
                                    .isComposing
                                    ? event.target.value
                                    : capCodePoints(
                                        event.target.value,
                                        DISPUTE_REASON_MAX,
                                      ),
                                )
                              }
                              onCompositionEnd={(event) =>
                                setDisputeReason(
                                  capCodePoints(
                                    event.currentTarget.value,
                                    DISPUTE_REASON_MAX,
                                  ),
                                )
                              }
                              rows={2}
                              className="w-full rounded-xl border border-[var(--fs-amber-border)] bg-[var(--fs-surface-1)] px-3 py-2 text-sm text-[var(--fs-text)] placeholder:text-[var(--fs-text-muted)]"
                              placeholder="مثال: دفعت كاش والمبلغ ما اتأكدش"
                            />
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => void handleDispute(settlement)}
                                disabled={actionPending !== null}
                                aria-busy={actionPending === `dispute-${disputeKey}` || undefined}
                                className="min-h-[44px] rounded-xl bg-[var(--fs-brand)] px-4 py-2.5 text-sm font-bold text-[var(--fs-on-brand)] hover:bg-[var(--fs-brand-hover)] disabled:opacity-60"
                              >
                                {actionPending === `dispute-${disputeKey}` ? "بنسجّل…" : "ابعت المشكلة"}
                              </button>
                              <button
                                type="button"
                                onClick={() => { setDisputeOpenKey(null); setDisputeReason(""); }}
                                disabled={actionPending !== null}
                                className="min-h-[44px] rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-1)] px-4 py-2.5 text-sm font-bold text-[var(--fs-text)] disabled:opacity-60"
                              >
                                إلغاء
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
        )}

        <section className={CARD} aria-labelledby="summary-rating">
          <h2 id="summary-rating" className="text-xl font-black">قيّم صاحب الرحلة</h2>
          <p className="mt-1 text-sm text-[var(--fs-text-muted)]">نجوم بس، من غير تعليق مكتوب — والتقييم لصاحب الرحلة مش للمشوار نفسه.</p>
          {isPayee ? (
            <p className="mt-4 text-center text-sm font-bold text-[var(--fs-text-muted)]">
              دي رحلتك، فمش هتقيّم نفسك — الركّاب اللي أكّدوا ركوبهم يقدروا يقيّموك بالنجوم من نفس الشاشة دي، والتقييم بيأثر في متوسط تقييمك.
            </p>
          ) : canRate ? (
            <>
          <div dir="ltr" role="group" aria-label="اختر تقييمك بالنجوم" className="mt-4 flex justify-center gap-1">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                aria-label={`${star} من ٥ نجوم${rating === star ? " — اختيارك الحالي" : ""}${existingRating !== null ? " — التقييم اتسجّل ومش قابل للتعديل" : ""}`}
                aria-pressed={rating === star}
                disabled={existingRating !== null || ratingSubmitting}
                onClick={() => {
                  setRating(star);
                  setRatingMessage(null);
                }}
                className={`p-1 text-4xl leading-none transition hover:scale-110 ${
                  star <= rating ? "text-[var(--fs-brand)]" : "text-[var(--fs-border-strong)]"
                }`}
              >
                ★
              </button>
            ))}
          </div>
          {existingRating === null && (
            <p className="mt-2 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">
              التقييم مرة واحدة ومش قابل للتعديل بعد التسجيل، وبيأثر في متوسط تقييم صاحب الرحلة.
            </p>
          )}
          <button
            type="button"
            disabled={rating === 0 || existingRating !== null || ratingSubmitting}
            aria-busy={ratingSubmitting || undefined}
            onClick={() => {
              if (!db) {
                setRatingMessage(`دي معاينة بس: تقييمك ${rating} من ٥ ما اتسجّلش بجد.`);
                return;
              }
              void submitRating();
            }}
            className="mx-auto mt-4 block min-h-[44px] rounded-xl border border-[var(--fs-border-strong)] px-5 py-2.5 text-sm font-bold text-[var(--fs-text)] hover:bg-[var(--fs-surface-2)] disabled:opacity-40"
          >
            {existingRating !== null
              ? "اتسجّل تقييمك — مش قابل للتعديل"
              : ratingSubmitting
                ? "بنسجّل…"
                : "سجّل تقييمي"}
          </button>
          {ratingMessage && (
            <p role="status" className={`mt-3 text-center text-sm font-bold ${/مقدرناش|انتهت جلستك|بيفتح بعد|متاح بس/.test(ratingMessage) ? "text-[var(--fs-amber-text)]" : "text-[var(--fs-success-text)]"}`}>
              {ratingMessage}
            </p>
          )}
            </>
          ) : (
            <p className="mt-4 text-center text-sm font-bold text-[var(--fs-text-muted)]">
              {ratingOpensAfterBoarding
                ? "التقييم بيفتح بعد ما تأكّد ركوبك برقم الركوب مع الكابتن."
                : "التقييم متاح بس للركّاب اللي أكّدوا ركوبهم في المشوار ده."}
            </p>
          )}
        </section>

        <Link
          href={`/trips/${tripId}/lobby`}
          className="flex min-h-[44px] items-center justify-center text-center text-sm font-semibold text-[var(--fs-text-muted)] underline-offset-4 transition hover:text-[var(--fs-success-text)] hover:underline"
        >
          عرض شات وتفاصيل الرحلة
        </Link>
      </div>
    </main>
  );
}

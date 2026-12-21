"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, BadgeCheck, Car, ChevronLeft, MapPin, MessageCircle, Plus, RotateCcw, Search, ShieldCheck, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { getDb, getLiveSessionUserId, isBackendConfigured, type Trip } from "@/lib/backend";
import MainButton from "@/components/MainButton";
import JoinCountdown from "@/components/JoinCountdown";
import ShareTripButton from "@/components/ShareTripButton";
import DriverTrustCard from "@/components/DriverTrustCard";
import { InstallCard } from "@/components/InstallApp";
import { useUserRole } from "@/lib/useUserRole";
import { useDialogA11y } from "@/lib/useDialogA11y";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import { AVATAR_URL_REFRESH_MS, getAvatarUrl } from "@/lib/upload";
import {
  PullRefreshIndicator,
  usePullToRefresh,
  type RefreshMode,
} from "@/components/PullToRefresh";
import { tripAdmitsGender } from "@/lib/gender-policy";
import { haptic } from "@/lib/haptics";
import { firstNameOf, nameInitial } from "@/lib/display-name";
import { parseAlreadyActiveTripId } from "@/lib/one-active-trip";
import { isOffline, offlineActionMessage } from "@/lib/offline";
import {
  driverPublishable,
  loadDriverEligibility,
  type DriverEligibility,
} from "@/lib/driver-eligibility";
import {
  coveringSubscription,
  daysRemainingInMonth,
  type DriverSubscription,
} from "@/lib/driver-subscription";
import {
  buildRepeatHref,
  pickRepeatLastTrip,
  type RepeatLastTrip,
  type RepeatTripRow,
} from "@/lib/repeat-last-trip";

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

// Money formatter for the per-seat price only: price_per_seat_egp is
// NUMERIC(8,2), so a driver can set a fractional price (40.5) and the
// summary charges it exactly (money(), max 2 fraction digits). Formatting
// the price with the integer numberFormatter above would advertise ٤١ ج.م
// for a 40.5 seat (or ٤٠ for 40.4). Seat/trip counts stay on the integer
// formatter.
const moneyFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 2,
});

function formatDeparture(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "الموعد مش واضح دلوقتي";
  }

  // Campus departure is a Cairo wall-clock time; a device set to
  // another timezone must not shift the meetup time it shows.
  // Weekday+time alone reads as today for a tomorrow/next-week trip;
  // carry the Cairo date too (same fix as matches/mine #519).
  return new Intl.DateTimeFormat("ar-EG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(date);
}

function formatDepartureTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("ar-EG", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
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
  return seats <= 10
    ? `${numberFormatter.format(seats)} مقاعد فاضية`
    : `${numberFormatter.format(seats)} مقعد فاضي`;
}

function compactSeatsLabel(seats: number): string {
  if (seats <= 0) return "مفيش أماكن";
  if (seats === 1) return "مكان فاضي";
  if (seats === 2) return "٢ فاضيين";
  return `${numberFormatter.format(seats)} فاضيين`;
}

function sonarCaption(
  loadedCount: number,
  visibleCount: number,
  hasMoreBeyondCap = false,
): string {
  // Bubbles are golden-angle scatter, not a map: position encodes
  // neither distance nor direction (same honesty as matches #608).
  const action =
    "مكان كل رحلة في البحث مش مقياس لبُعدها أو اتجاهها — دوس على أي واحدة شوف التفاصيل";

  // Batch cap hit before 20 joinable trips were found: more trips
  // exist past the scanned window, so an exact count would be a lie.
  if (hasMoreBeyondCap && loadedCount < 20) {
    return `دول أول رحلات مناسبة لقيناها حسب بداية موعد التحرك، ولسه في رحلات بمواعيد أبعد ما اتفحصتش. ${action}`;
  }
  if (loadedCount > visibleCount) {
    return loadedCount === 20
      ? `لقينا ٢٠ رحلة على الأقل — بنعرض أول ١٠ حسب بداية موعد التحرك. ${action}`
      : `لقينا ${numberFormatter.format(loadedCount)} رحلة — بنعرض أول ١٠ حسب بداية موعد التحرك. ${action}`;
  }
  if (visibleCount === 1) {
    return "لقينا رحلة واحدة — مكانها في البحث مش مقياس لبُعدها، دوس عليها شوف التفاصيل";
  }
  if (visibleCount === 2) {
    return `لقينا رحلتين — ${action}`;
  }
  return `لقينا ${numberFormatter.format(visibleCount)} رحلات — ${action}`;
}

export default function HomeClient({ browse }: { browse: boolean }) {
  const { role, profile, profileResolved } = useUserRole();
  // Taha (2026-12-10): the home page must be SIMPLE — a greeting, his
  // question, and two big buttons. The whole browse surface (search,
  // zones, filters, trips list, driver dashboard) lives one tap away
  // behind «دوّر على رحلة» at /home?browse=1. `browse` arrives as a prop
  // from the server page so the hub is in the first HTML — with
  // useSearchParams + Suspense fallback={null} the buttons only appeared
  // after hydration («اول ما بخش الزراير مبتظهرش»).
  const [trips, setTrips] = useState<Trip[]>([]);
  // True when the sonar scan hit its batch cap with joinable trips
  // still unfetched beyond it (caption/empty copy must not claim an
  // exact total or that no trips exist).
  const [tripsHasMore, setTripsHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  // Active group (Taha, 2026-12-10): «لو واحد في رحلة طلع في الصفحة انه
  // في جروب بشكل ذكي عشان يعرف يرجعله بسرعة» — a smart card on the hub
  // when the student already belongs to a live group.
  const [activeGroup, setActiveGroup] = useState<{
    id: string;
    destination: string;
    seatsAvailable: number;
    totalSeats: number;
    status: string;
    isCreator: boolean;
    tripMode: string;
    departureStart: string | null;
  } | null>(null);
  const activeGroupSeqRef = useRef(0);
  // Repeat-last-trip shortcut (#816): the student's own last finished
  // campus→home zone as a one-tap card. Null for first-time students
  // (no placeholder) and cleared synchronously on account switch, so
  // the previous account's destination never shows under a new session.
  const [repeatTrip, setRepeatTrip] = useState<
    (RepeatLastTrip & { meetupName: string | null }) | null
  >(null);
  const repeatTripSeqRef = useRef(0);
  const [driverSubscriptionActive, setDriverSubscriptionActive] =
    useState<boolean | null>(null);
  const [driverSubscriptionDays, setDriverSubscriptionDays] =
    useState<number | null>(null);
  // A paid proof awaiting admin confirmation (or a cancellation
  // awaiting its refund) is not «not subscribed yet»: reducing the
  // rows to the active boolean alone showed the pay-200 activation
  // pitch here to a driver who already paid (double-pay invite) or
  // is owed a refund — same fix as /driver/vehicles.
  const [driverSubscriptionPendingProof, setDriverSubscriptionPendingProof] =
    useState(false);
  const [
    driverSubscriptionCancelRequested,
    setDriverSubscriptionCancelRequested,
  ] = useState(false);
  const driverSubscriptionSeqRef = useRef(0);
  const [driverEligibility, setDriverEligibility] =
    useState<DriverEligibility | null>(null);
  const loadActiveGroup = useCallback(async (silent = false): Promise<boolean | null> => {
    if (browse) return null;
    const seq = ++activeGroupSeqRef.current;
    const active = () => seq === activeGroupSeqRef.current;
    {
      const db = getDb();
      const userId = await getLiveSessionUserId();
      if (!active()) return null;
      if (!db || !userId) {
        // Silent refresh preserves the card on a transient session/db
        // hiccup; genuine sign-out/switch is cleared non-silently by
        // the identity-invalidation handler below.
        if (!silent) setActiveGroup(null);
        return null;
      }
      const activeStatuses = ["matching", "locked", "boarding", "in_progress", "completed"];
      const [ownTrip, joined] = await Promise.all([
        db
          .from("trips")
          .select(
            "id,creator_id,trip_mode,destination_label,seats_available,total_seats,status,departure_window_start,departure_window_end,updated_at",
          )
          .eq("creator_id", userId)
          .in("status", activeStatuses)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(5),
        db
          .from("trip_participants")
          .select(
            "trip_id,trips(id,creator_id,trip_mode,destination_label,seats_available,total_seats,status,departure_window_start,departure_window_end,created_at,updated_at)",
          )
          .eq("user_id", userId)
          .neq("status", "cancelled")
          // Latest joins first: unordered limit(5) could return five old
          // completed participations and miss the active joined trip
          // (the active join is always the most recent one).
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(5),
      ]);
      if (!active()) return null;
      type TripRow = {
        id: string;
        destination_label?: string | null;
        seats_available?: number | null;
        total_seats?: number | null;
        creator_id?: string | null;
        trip_mode?: string | null;
        status?: string | null;
        departure_window_start?: string | null;
        departure_window_end?: string | null;
        created_at?: string | null;
        updated_at?: string | null;
      };
      let found: TripRow | null = null;
      const isStaleCompleted = (trip: TripRow): boolean => {
        // Gemini nav spec: the completed banner («احسب نصيبك وقيّم»)
        // lives at most 24h after completion so cash/rating are not
        // forgotten at drop-off, then رحلاتي owns it.
        if (trip.status !== "completed") return false;
        // Taha 2026-12-20: student groups settle with Uber themselves —
        // no finished-trip «احسب نصيبك وقيّم» card. Driver trips keep
        // their summary/ratings card.
        if (trip.trip_mode !== "driver_carpool") return true;
        const updated = trip.updated_at
          ? new Date(trip.updated_at).getTime()
          : Number.NaN;
        return Number.isNaN(updated) || Date.now() - updated > 24 * 60 * 60 * 1000;
      };
      const hasEndedDepartureWindow = (trip: TripRow): boolean => {
        // Boarding and in-progress groups stay available after pickup time.
        if (trip.status !== "matching" && trip.status !== "locked") {
          return false;
        }
        const end = trip.departure_window_end
          ? new Date(trip.departure_window_end).getTime()
          : Number.NaN;
        return !Number.isNaN(end) && end <= Date.now();
      };
      if (!ownTrip.error && Array.isArray(ownTrip.data)) {
        found =
          [...(ownTrip.data as TripRow[])]
            .sort(
              (a, b) =>
                Number(a.status === "completed") -
                Number(b.status === "completed"),
            )
            .find(
            (trip) => !hasEndedDepartureWindow(trip) && !isStaleCompleted(trip),
          ) ?? null;
      }
      if (!found && !joined.error && Array.isArray(joined.data)) {
        const joinedRows = [
          ...(joined.data as Array<{ trips?: TripRow | TripRow[] | null }>),
        ].sort((a, b) => {
          const tripOf = (row: { trips?: TripRow | TripRow[] | null }) =>
            Array.isArray(row.trips) ? row.trips[0] : row.trips;
          return (tripOf(b)?.created_at ?? "").localeCompare(
            tripOf(a)?.created_at ?? "",
          );
        });
        for (const row of joinedRows) {
          const trip = Array.isArray(row.trips) ? row.trips[0] : row.trips;
          if (
            trip &&
            activeStatuses.includes(trip.status ?? "") &&
            !hasEndedDepartureWindow(trip) &&
            !isStaleCompleted(trip)
          ) {
            found = trip;
            break;
          }
        }
      }
      if (!active()) return null;
      // A failed query proves nothing about membership: preserve the
      // current card instead of clearing it on a transient error.
      // Only a confirmed-empty result (both queries succeeded) clears.
      if (!found && (ownTrip.error || joined.error)) return false;
      // Clear when none: a reload after sign-out / account switch must
      // not keep the previous user's group card on screen.
      setActiveGroup(
        found
          ? {
              id: found.id,
              destination: found.destination_label || "رحلتك",
              seatsAvailable: found.seats_available ?? 0,
              totalSeats: found.total_seats ?? 4,
              status: found.status ?? "matching",
              isCreator: found.creator_id === userId,
              tripMode: found.trip_mode ?? "rider_split",
              departureStart: found.departure_window_start ?? null,
            }
          : null,
      );
      return true;
    }
  }, [browse]);

  const loadRepeatTrip = useCallback(async (silent = false): Promise<boolean | null> => {
    if (browse) return null;
    const seq = ++repeatTripSeqRef.current;
    const active = () => seq === repeatTripSeqRef.current;
    const db = getDb();
    const userId = await getLiveSessionUserId();
    if (!active()) return null;
    if (!db || !userId) {
      // Same rule as the active-group card: silent refresh preserves
      // on a transient hiccup; sign-out/switch clears non-silently
      // via the identity-invalidation handler below.
      if (!silent) setRepeatTrip(null);
      return null;
    }
    // Own history only: trips the student created, plus trips they
    // joined (their own dropoff zone). RLS already scopes both reads
    // to the signed-in student; the explicit user filters keep it
    // that way even if a policy widens later.
    const [ownTrip, joined] = await Promise.all([
      db
        .from("trips")
        .select(
          "destination_label,meetup_point_id,status,created_at,departure_window_end",
        )
        .eq("creator_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(10),
      db
        .from("trip_participants")
        .select(
          "dropoff_label,created_at,trips(destination_label,meetup_point_id,status,created_at,departure_window_end)",
        )
        .eq("user_id", userId)
        .neq("status", "cancelled")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(10),
    ]);
    if (!active()) return null;
    // A failed query proves nothing about history: preserve the card
    // instead of clearing it on a transient error (active-group rule).
    if (ownTrip.error || joined.error) return false;
    const rows: RepeatTripRow[] = [
      ...((ownTrip.data ?? []) as RepeatTripRow[]),
      ...(
        (joined.data ?? []) as Array<{
          dropoff_label?: string | null;
          trips?: RepeatTripRow | RepeatTripRow[] | null;
        }>
      ).flatMap((row) => {
        const trip = Array.isArray(row.trips) ? row.trips[0] : row.trips;
        return trip
          ? [{ ...trip, dropoff_label: row.dropoff_label ?? null }]
          : [];
      }),
    ];
    const picked = pickRepeatLastTrip(rows);
    if (!picked) {
      setRepeatTrip(null);
      return true;
    }
    // Meetup name is decoration on the card; a failed lookup keeps
    // the shortcut and just drops the name.
    let meetupName: string | null = null;
    if (picked.meetupPointId) {
      const meetup = await db
        .from("campus_meetup_points")
        .select("name")
        .eq("id", picked.meetupPointId)
        .maybeSingle();
      if (!active()) return null;
      if (!meetup.error && meetup.data) {
        meetupName =
          String((meetup.data as { name?: unknown }).name ?? "") || null;
      }
    }
    if (active()) setRepeatTrip({ ...picked, meetupName });
    return true;
  }, [browse]);

  const loadDriverSubscription = useCallback(async (_silent = false): Promise<boolean | null> => {
    // Guard branch below always clears (role/mode change is
    // authoritative); query errors already preserve current state,
    // so silent and non-silent share this body.
    const seq = ++driverSubscriptionSeqRef.current;
    const active = () => seq === driverSubscriptionSeqRef.current;
    if (browse || role !== "driver_verified" || !profile?.user_id) {
      if (active()) {
        setDriverSubscriptionActive(null);
        setDriverSubscriptionDays(null);
        setDriverSubscriptionPendingProof(false);
        setDriverSubscriptionCancelRequested(false);
        setDriverEligibility(null);
      }
      return null;
    }
    const db = getDb();
    if (!db) return false;
    const { data, error } = await db
      .from("driver_subscriptions")
      .select("*")
      .eq("user_id", profile.user_id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(4);
    if (!active()) return null;
    if (error) return false;
    const rows = (data ?? []) as unknown as DriverSubscription[];
    const covering = coveringSubscription(rows);
    setDriverSubscriptionActive(covering !== null);
    setDriverSubscriptionPendingProof(
      rows.some((row) => row.status === "proof_submitted"),
    );
    setDriverSubscriptionCancelRequested(
      rows.some((row) => row.status === "cancel_requested"),
    );
    setDriverSubscriptionDays(
      covering ? daysRemainingInMonth(covering) : null,
    );
    const elig = await loadDriverEligibility(db, profile.user_id);
    if (active() && elig) setDriverEligibility(elig);
    return true;
  }, [browse, profile?.user_id, role]);

  // Initial loads, the hub 15s poll, and the sonar 20s sweep all run
  // through the pull-to-refresh coordinator defined below (issue
  // #814), so they can never race a manual pull or each other.

  const router = useRouter();

  // Trip card (Taha, 2026-12-10): tapping a sonar bubble does NOT enter
  // the chat — it opens a card with all the trip info + members, join
  // button below; joining takes you into the chat.
  type CardMember = {
    user_id: string;
    full_name: string;
    faculty?: string | null;
    role: string;
    seats_reserved: number;
    avatar_key?: string | null;
    // Driver trust card (#952) from get_trip_members.
    rating_avg?: number | string | null;
    rating_count?: number | null;
    completed_driver_trips?: number | null;
    student_verified?: boolean | null;
    driver_verified?: boolean | null;
    vehicle_verified?: boolean | null;
    vehicle_label?: string | null;
  };
  const [cardTrip, setCardTrip] = useState<Trip | null>(null);
  const cardDialogRef = useDialogA11y<HTMLDivElement>(cardTrip !== null, () =>
    setCardTrip(null),
  );
  const cardRequestRef = useRef(0);
  const [cardMembers, setCardMembers] = useState<CardMember[] | null>(null);
  const [cardMembersError, setCardMembersError] = useState(false);
  const [cardMeetup, setCardMeetup] = useState<string | null>(null);
  const [cardJoining, setCardJoining] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  // Issue #954: current live trip blocking this booking, for one-tap switch.
  const [switchFromTripId, setSwitchFromTripId] = useState<string | null>(null);
  const [waitlistJoinedTripId, setWaitlistJoinedTripId] = useState<string | null>(null);
  const cardErrorRef = useRef<HTMLParagraphElement | null>(null);
  // The error box lives inside the sheet's scroll region (Gemini
  // 2026-12-15): if a join fails while scrolled up, bring it into
  // view above the pinned join footer instead of failing silently.
  useEffect(() => {
    if (cardError) {
      cardErrorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [cardError]);
  const [cardAvatarUrls, setCardAvatarUrls] = useState<Record<string, string>>({});
  // Card avatar signed URLs expire after 300s (upload.ts): while the
  // sonar card stays open, re-sign its members' photos on the refresh
  // cadence. The request-id guard drops results for a card that was
  // closed/replaced meanwhile; a failed refresh keeps the old URL.
  const cardTripId = cardTrip?.id ?? null;
  useEffect(() => {
    if (!cardTripId || !cardMembers?.some((member) => member.avatar_key)) {
      return;
    }
    const requestId = cardRequestRef.current;
    const members = cardMembers;
    const timer = window.setInterval(() => {
      for (const member of members) {
        if (!member.avatar_key) continue;
        void getAvatarUrl(member.avatar_key).then((url) => {
          if (requestId !== cardRequestRef.current) return;
          if (url) {
            setCardAvatarUrls((prev) => ({ ...prev, [member.user_id]: url }));
          }
        });
      }
    }, AVATAR_URL_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [cardTripId, cardMembers]);
  // Handler epoch (2026-12-15): bumped on identity change so an
  // in-flight joinFromCard from the previous account cannot navigate
  // the new account into the old trip's lobby, graft its error onto
  // the new account's card, clear its joining spinner, or reopen the
  // old card via the already-reserved branch.
  const identityEpochRef = useRef(0);
  // Synchronous join lock (2026-12-16): cardJoining state is stale
  // same-tick, so a double-tap ran two reserve_trip_seat RPCs and
  // the loser's already-reserved/error branch raced the winner's
  // lobby navigation.
  const joinLockRef = useRef<symbol | null>(null);

  const ptrRef = useRef<ReturnType<typeof usePullToRefresh> | null>(null);
  const tripsSeqRef = useRef(0);
  const hasLoadedTripsRef = useRef(false);

  // Cross-tab sign-out / account switch: the previous user's active
  // group card and any open sonar info card (member names/avatars,
  // join action) must not stay on screen under the new session.
  useAuthIdentityInvalidation(() => {
    identityEpochRef.current += 1;
    joinLockRef.current = null;
    activeGroupSeqRef.current += 1;
    driverSubscriptionSeqRef.current += 1;
    tripsSeqRef.current += 1;
    setDriverSubscriptionActive(null);
    setDriverSubscriptionDays(null);
    setDriverSubscriptionPendingProof(false);
    setDriverSubscriptionCancelRequested(false);
    setDriverEligibility(null);
    setTripsHasMore(false);
    // The sonar list itself is viewer-filtered (blocked
    // creators/participants + gender policy), so it is the previous
    // account's data: left set, its bubbles stayed visible and
    // tappable under the new identity during the reload — and
    // indefinitely if that reload failed (the catch only sets the
    // error banner). Clear it like matches clears setMatches([]);
    // resetting hasLoadedTripsRef makes the reload show the
    // searching state instead of a false «no trips» empty sonar.
    setTrips([]);
    setError(null);
    hasLoadedTripsRef.current = false;
    setActiveGroup(null);
    // The repeat card is the previous account's destination: clear it
    // synchronously and drop any in-flight load before reloading.
    repeatTripSeqRef.current += 1;
    setRepeatTrip(null);
    cardRequestRef.current += 1;
    setCardTrip(null);
    setCardMembers(null);
    setCardMembersError(false);
    setCardMeetup(null);
    setCardJoining(false);
    setCardError(null);
    // The switch offer and waitlist-joined stamp are per-account: left
    // set, the next card the new account opens renders the previous
    // account's switch buttons/lobby link and a disabled «إنت في
    // قائمة الانتظار» button for an account that never joined.
    setSwitchFromTripId(null);
    setWaitlistJoinedTripId(null);
    setCardAvatarUrls({});
    ptrRef.current?.resetFreshness();
    void ptrRef.current?.refreshInitial();
  });


  // رقم الطلب بيمنع رد قديم من إنه يغيّر بيانات كارت رحلة اتفتحت بعده.
  // ولو تحميل الأعضاء فشل، بنظهر خطأ ومحاولة تانية بدل ما نوهم المستخدم إن مفيش أعضاء.
  async function openTripCard(trip: Trip) {
    const requestId = ++cardRequestRef.current;
    setCardTrip(trip);
    setCardMembers(null);
    setCardMembersError(false);
    setCardMeetup(null);
    setCardError(null);
    // A switch offer belongs to the card whose join produced it; on a
    // different card its buttons would render without the cardError
    // explanation that was just cleared. A fresh join re-derives it.
    setSwitchFromTripId(null);
    const db = getDb();
    if (!db) {
      // No client = members unknown, not an empty group: surface the
      // members-error copy instead of phantom empty seats only.
      setCardMembersError(true);
      setCardMembers([]);
      return;
    }
    const [membersResult, meetupResult] = await Promise.all([
      db.rpc("get_trip_members", { p_trip_id: trip.id }),
      trip.meetup_point_id
        ? db
            .from("campus_meetup_points")
            .select("name")
            .eq("id", trip.meetup_point_id)
            .maybeSingle()
        : Promise.resolve(null),
    ]);
    if (requestId !== cardRequestRef.current) return;
    const members =
      !membersResult.error && Array.isArray(membersResult.data)
        ? (membersResult.data as CardMember[])
        : [];
    if (membersResult.error || !Array.isArray(membersResult.data)) {
      setCardMembersError(true);
      setCardMembers([]);
    } else {
      setCardMembers(members);
    }
    setCardAvatarUrls({});
    for (const member of members) {
      if (member.avatar_key) {
        void getAvatarUrl(member.avatar_key).then((url) => {
          if (requestId !== cardRequestRef.current) return;
          if (url) {
            setCardAvatarUrls((prev) => ({ ...prev, [member.user_id]: url }));
          }
        });
      }
    }
    setCardMeetup(
      meetupResult && !meetupResult.error && meetupResult.data
        ? String((meetupResult.data as { name?: unknown }).name ?? "") || null
        : null,
    );
  }


  async function joinWaitlistFromCard() {
    if (!cardTrip || cardJoining) return;
    const db = getDb();
    if (!db) return;
    // Same identity-epoch guard as joinFromCard: a result landing
    // after a cross-tab account switch must not stamp the joined
    // state, switch offer or error under the new identity.
    const epoch = identityEpochRef.current;
    const trip = cardTrip;
    const stale = () => epoch !== identityEpochRef.current;
    setCardJoining(true);
    setCardError(null);
    try {
      const { error } = await db.rpc("join_waitlist", {
        p_trip_id: trip.id,
        p_seats: 1,
        p_intent_id: null,
      });
      if (stale()) return;
      if (error) throw error;
      setWaitlistJoinedTripId(trip.id);
      haptic("join");
    } catch (e) {
      if (stale()) return;
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      const activeTripId = parseAlreadyActiveTripId(message);
      if (activeTripId) setSwitchFromTripId(activeTripId);
      setCardError(
        /seats_available/i.test(message)
          ? "في مكان فاضي دلوقتي — احجز على طول بدل الانتظار."
          : activeTripId
            ? "إنت حاجز في مشوار شغال دلوقتي، ومينفعش تستنى مشوار تاني في نفس الوقت."
            : /removed_from_trip|already_in_trip/i.test(message)
              ? "مينفعش تستنى المشوار ده. دوّر على مشوار تاني."
              : "معرفناش نضيفك لقائمة الانتظار دلوقتي. جرّب تاني.",
      );
    } finally {
      if (!stale()) setCardJoining(false);
    }
  }

  async function joinFromCard(replaceTripId: string | null = null) {
    if (!cardTrip || cardJoining || joinLockRef.current) return;
    const db = getDb();
    if (!db) return;
    // Issue #812: offline is a connection problem, not a join failure —
    // say so before dispatching, and leave the card retryable in place.
    if (isOffline()) {
      setCardError(offlineActionMessage("نضمّك للرحلة"));
      return;
    }
    const lockToken = Symbol();
    joinLockRef.current = lockToken;
    const releaseLock = () => {
      if (joinLockRef.current === lockToken) joinLockRef.current = null;
    };
    // Capture identity epoch + trip at entry; dispatch is synchronous
    // from here, so the RPC runs as the clicking account — the epoch
    // only gates post-await UI effects after a cross-tab switch.
    const epoch = identityEpochRef.current;
    const trip = cardTrip;
    const stale = () => epoch !== identityEpochRef.current;
    setCardJoining(true);
    setCardError(null);
    if (!replaceTripId) setSwitchFromTripId(null);
    try {
      const { error } = await db.rpc("reserve_trip_seat", {
        p_trip_id: trip.id,
        p_seats: 1,
        p_intent_id: null,
        p_dropoff_label: trip.destination_label ?? null,
        p_replace_trip_id: replaceTripId,
      });
      if (error) throw error;
      if (stale()) return;
      haptic("join");
      // Discard any in-flight hub refresh so a pre-join result cannot
      // overwrite state if navigation returns to a still-mounted home.
      activeGroupSeqRef.current += 1;
      router.push(`/trips/${trip.id}/lobby`);
      // Keep the lock during navigation flight; timed token-checked
      // release so a failed push / back-navigation to a still-mounted
      // home cannot strand the join button locked forever.
      window.setTimeout(() => {
        if (joinLockRef.current === lockToken) {
          joinLockRef.current = null;
          setCardJoining(false);
        }
      }, 3000);
    } catch (e) {
      if (stale()) return;
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      const activeTripId = parseAlreadyActiveTripId(message);
      if (activeTripId) {
        // One active trip (#954): show the choice, never a raw error.
        setSwitchFromTripId(activeTripId);
        setCardError(
          "إنت حاجز في مشوار شغال دلوقتي، ومينفعش تحجز في مشوارين في نفس الوقت. تقدر تبدّل للمشوار ده على طول، أو ترجع لمشوارك الحالي.",
        );
        releaseLock();
        setCardJoining(false);
        return;
      }
      if (/already reserved/i.test(message)) {
        // openTripCard clears cardError at its start, so re-sync FIRST, then set the message; the reloaded members flip the card to the 'إنت في المجموعة — ادخل الشات' link.
        void openTripCard(trip);
        setCardError("إنت في المجموعة أصلًا — ادخل الشات.");
        releaseLock();
        setCardJoining(false);
        return;
      }
      setCardError(
        /removed_from_trip/i.test(message)
          ? "منظم المشوار شالك من الجروب ده، فمينفعش ترجعله. دوّر على مشوار تاني."
          : /driver_car_under_review/i.test(message)
          ? "عربية السائق مش موثّقة دلوقتي، فمش هينفع تحجز مكان في المشوار ده. دوّر على مشوار تاني."
          : /not verified|temporarily restricted/i.test(message)
          ? "حسابك لسه مش موثّق أو موقوف مؤقتًا عن الانضمام. تابع حالة التوثيق من ملفك الشخصي، ولو موقوف جرّب تاني بعد ما فترة الإيقاف تخلص."
          : /Insufficient seats/i.test(message)
            ? "المقاعد اكتملت خلاص — مفيش مكان فاضي في الرحلة دي."
            : /no longer accepting/i.test(message)
              ? "الرحلة دي قفلت ومبقتش بتقبل انضمام."
            : /departure window has ended/i.test(message)
              ? "وقت الانضمام للمشوار ده خلص."
              : /own trip/i.test(message)
                ? "دي رحلتك إنت — ادخل الشات على طول."
                : /gender policy/i.test(message)
                  ? trip.gender_policy === "female_only"
                    ? "المجموعة دي للبنات بس."
                    : trip.gender_policy === "male_only"
                      ? "المجموعة دي للولاد بس."
                      : "المجموعة دي مخصصة لنوع معيّن."
                  : /blocked user/i.test(message)
                    ? "مش هينفع تنضم لمجموعة فيها حد حاظرك أو إنت حاظره."
                    : /unauthorized/i.test(message)
                      ? "سجّل دخول الأول عشان تنضم."
                      : "معرفناش نضمّك للرحلة دلوقتي. جرّب تاني.",
      );
      releaseLock();
      setCardJoining(false);
    }
  }

  const loadTrips = useCallback(async (mode: RefreshMode): Promise<boolean | null> => {
      const seq = ++tripsSeqRef.current;
      const active = () => seq === tripsSeqRef.current;
      // Skeleton only before the first successful load; manual and
      // silent refreshes keep the current sonar on screen (#814).
      if (mode === "initial" && !hasLoadedTripsRef.current) {
        setLoading(true);
      }

      const db = getDb();

      if (!db) {
        if (active()) {
          if (isBackendConfigured()) {
            // Configured backend whose client failed to initialize is an
            // outage, not preview (same gate as #323-#329): don't claim
            // «وضع المعاينة» and don't wipe trips already on the sonar
            // during the 20s sweep — show the load error + retry instead.
            setPreviewMode(false);
            setError("مش قادرين نحمّل الرحلات دلوقتي. ممكن يكون في مشكلة في النت أو جلستك انتهت — جرّب تاني، ولو فضلت المشكلة سجّل دخول من جديد.");
          } else {
            setPreviewMode(true);
            setTrips([]);
            setTripsHasMore(false);
          }
          setLoading(false);
          return isBackendConfigured() ? false : null;
        }
        return null;
      }

      try {
        // Blocked creators (R18) and gender-incompatible trips are
        // filtered client-side, so a single earliest-20 fetch lets
        // unjoinable trips consume the whole budget: joinable trips
        // past position 20 never appeared, the caption undercounted,
        // and 20 unjoinable earliest trips rendered the false
        // "no trips yet" empty state. Page in batches of 20 with a
        // keyset cursor on (departure_window_start, id) — offset paging
        // would skip rows when earlier trips fill/expire between batches
        // — until 20 joinable trips are collected or the list is
        // exhausted, capped at 10 batches so a heavily filtered account
        // cannot stall the 20s sweep. Extra batches only happen when
        // unjoinable trips actually crowd the first one.
        const BATCH_SIZE = 20;
        const MAX_BATCHES = 10;
        const windowEndFloor = new Date().toISOString();
        const fetchBatch = (cursor: { start: string; id: string } | null) => {
          let query = db
            .from("trips")
            .select(
              "id,creator_id,trip_mode,status,departure_window_start,departure_window_end,seats_available,total_seats,meetup_point_id,gender_policy,price_per_seat_egp,destination_label",
            )
            .eq("status", "matching")
            // Issue #957: full trips stay visible as «اكتملت — بلّغني
            // لو فضي مكان» waitlist cards (sorted last below), never
            // presented as directly bookable. Ended windows still hide.
            .gte("departure_window_end", windowEndFloor);
          if (cursor) {
            query = query.or(
              `departure_window_start.gt."${cursor.start}",and(departure_window_start.eq."${cursor.start}",id.gt.${cursor.id})`,
            );
          }
          return query
            .order("departure_window_start", { ascending: true })
            .order("id", { ascending: true })
            .limit(BATCH_SIZE);
        };

        // Trips and the blocked-ids lookup are independent — run them in
        // parallel (they used to be sequential, which stacked two network
        // round trips before the list could render).
        const tripsQuery = fetchBatch(null);

        const blockedQuery = profile?.user_id
          ? db.rpc("list_blocked_user_ids")
          : Promise.resolve({ data: null, error: null });

        const [{ data, error: queryError }, blockedResult] = await Promise.all([
          tripsQuery,
          blockedQuery,
        ]);

        if (!active()) return null;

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

        if (!active()) return null;

        // R18: /home used to show blocked creators' trips although matching and
        // booking exclude blocks both ways; mirror that for the browse list.
        // Same for gender policy: find_matching_trips excludes trips whose
        // بنات بس/ولاد بس policy rejects the viewer and reserve_trip_seat
        // refuses the join, so a signed-in viewer only collects trips that
        // admit their gender (own trip exempt; guests keep discovery with
        // the badge, they cannot join anything until signup anyway).
        const viewerId = profile?.user_id ?? null;
        const viewerGender = profile?.gender ?? null;
        const filtered: Trip[] = [];
        const seenIds = new Set<string>();
        let batch = loadedTrips;
        let hasMoreBeyondCap = false;
        for (let batchIndex = 0; batchIndex < MAX_BATCHES; batchIndex += 1) {
          if (batchIndex > 0) {
            const last = batch[batch.length - 1];
            const { data: nextData, error: nextError } = await fetchBatch({
              start: last.departure_window_start,
              id: last.id,
            });
            if (!active()) return null;
            if (nextError) {
              throw new Error(nextError.message);
            }
            batch = Array.isArray(nextData)
              ? (nextData as unknown as Trip[])
              : [];
          }
          // reserve_trip_seat also bars a block with any active
          // participant, not just the creator; participants are not
          // readable pre-join, so ask the definer RPC which of these
          // trips would hard-fail on join and hide them (best effort:
          // on error keep the creator-only filter above).
          const blockedTripIds = new Set<string>();
          if (viewerId && batch.length > 0) {
            try {
              const { data: blockedRows, error: blockedTripsError } =
                await db.rpc("trips_with_blocked_participant", {
                  p_trip_ids: batch.map((trip) => trip.id),
                });
              if (!active()) return null;
              if (!blockedTripsError && Array.isArray(blockedRows)) {
                for (const row of blockedRows as Array<{ trip_id?: string }>) {
                  if (row.trip_id) blockedTripIds.add(row.trip_id);
                }
              }
            } catch {
              if (!active()) return null;
            }
          }
          for (const trip of batch) {
            if (
              blockedUserIds.has(trip.creator_id) ||
              blockedTripIds.has(trip.id) ||
              seenIds.has(trip.id)
            ) {
              continue;
            }
            if (
              viewerId &&
              trip.creator_id !== viewerId &&
              !tripAdmitsGender(trip.gender_policy, viewerGender)
            ) {
              continue;
            }
            seenIds.add(trip.id);
            filtered.push(trip);
            if (filtered.length >= BATCH_SIZE) break;
          }
          if (filtered.length >= BATCH_SIZE || batch.length < BATCH_SIZE) {
            break;
          }
          if (batchIndex === MAX_BATCHES - 1) {
            hasMoreBeyondCap = true;
          }
        }
        if (!active()) return null;
        setPreviewMode(false);
        setError(null);
        setTrips(filtered);
        // Full (waitlist-only) trips last, bookable first; stable otherwise.
        setTrips(
          [...filtered].sort(
            (a, b) =>
              Number(a.seats_available <= 0) - Number(b.seats_available <= 0),
          ),
        );
        setTripsHasMore(hasMoreBeyondCap);
        hasLoadedTripsRef.current = true;
        return true;
      } catch {
        if (active()) {
          setError("مش قادرين نحمّل الرحلات دلوقتي. ممكن يكون في مشكلة في النت أو جلستك انتهت — جرّب تاني، ولو فضلت المشكلة سجّل دخول من جديد.");
          return false;
        }
        return null;
      } finally {
        if (active()) {
          setLoading(false);
        }
      }
  }, [profile]);

  // Pull-to-refresh coordinator (#814): the initial load, hub 15s
  // poll, sonar 20s sweep, pull gesture, and refresh button all share
  // one single-flight gate, and freshness stamps only on success.
  const activationGate =
    role !== "guest" &&
    role !== "loading" &&
    ((profileResolved && !profile) ||
      (profile?.student_status && profile.student_status !== "verified"));
  const ptr = usePullToRefresh({
    enabled: !activationGate && !previewMode,
    onRefresh: async (mode) => {
      if (browse) return loadTrips(mode);
      // Hub: silent ticks refresh only the hub surfaces (existing
      // behaviour); a manual pull / initial load also re-checks the
      // sonar trips so a guest pull still fetches something real.
      const results = await Promise.all([
        loadActiveGroup(mode !== "initial"),
        loadDriverSubscription(mode !== "initial"),
        loadRepeatTrip(mode !== "initial"),
        mode === "silent" ? Promise.resolve(null) : loadTrips(mode),
      ]);
      if (results.some((result) => result === false)) return false;
      if (results.some((result) => result === true)) return true;
      return null;
    },
  });
  const { refreshInitial, refreshSilently, resetFreshness } = ptr;
  useEffect(() => {
    ptrRef.current = ptr;
  });

  // Hub <-> browse is a different list: never carry one surface's
  // freshness stamp onto the other.
  const prevBrowseRef = useRef(browse);
  useEffect(() => {
    if (prevBrowseRef.current !== browse) {
      prevBrowseRef.current = browse;
      resetFreshness();
    }
  }, [browse, resetFreshness]);

  useEffect(() => {
    void refreshInitial();
  }, [
    refreshInitial,
    browse,
    profile?.user_id,
    profile?.gender,
    role,
  ]);

  // Silent timers (hub 15s, sonar sweep 20s) via the shared poller
  // (#939): failure backoff with jitter, zero requests offline/hidden,
  // immediate refresh on online/visibility/focus. Routed through the
  // coordinator so a tick landing mid-pull joins that fetch instead
  // of stacking a duplicate.
  usePolling(() => refreshSilently(), {
    intervalMs: browse ? 20000 : 15000,
    refreshOnFocus: true,
  });

  // Discard in-flight commits after unmount.
  useEffect(
    () => () => {
      tripsSeqRef.current += 1;
      activeGroupSeqRef.current += 1;
      driverSubscriptionSeqRef.current += 1;
      repeatTripSeqRef.current += 1;
    },
    [],
  );

  // Keep an open info sheet honest: the 20s sweep reloads `trips`,
  // but cardTrip was a tap-time snapshot, so seats/price stayed stale
  // while the sheet sat open (join then failed against live seats).
  // Sync the open card from the fresh list when its trip is present;
  // absence can just be the paging cap, so never close it from here.
  useEffect(() => {
    if (!cardTrip) return;
    const fresh = trips.find((trip) => trip.id === cardTrip.id);
    if (
      fresh &&
      (fresh.seats_available !== cardTrip.seats_available ||
        fresh.price_per_seat_egp !== cardTrip.price_per_seat_egp ||
        fresh.departure_window_start !== cardTrip.departure_window_start)
    ) {
      setCardTrip(fresh);
    }
  }, [trips, cardTrip]);

  const visibleTrips = trips.slice(0, 10);
  const noProfile = profileResolved && !profile;

  // Taha (2026-12-10): «المفروض يطلعله انه بأنتظار التفعيل، وميشتغلش
  // حسابه الا لما انا من اميل الادمن اوافق عليه» — a signed-in student
  // whose ID is not approved yet gets ONLY the waiting screen; the hub
  // and sonar stay closed until the admin approves. A confirmed missing
  // profile means onboarding is unfinished and gets the completion screen
  // instead of bypassing the gate (profile?.student_status was falsy).
  if (activationGate) {
    const rejected = profile?.student_status === "rejected";
    // A suspended student can't lift the suspension by re-uploading an ID:
    // the profile shows no upload form, and the DB guard excludes suspended.
    const suspended = profile?.student_status === "suspended";
    return (
      <main aria-labelledby="home-guest-heading" className="flex min-h-[70svh] flex-col justify-center gap-5 px-5 py-8">
        <section aria-labelledby="home-guest-heading" className="fs-pop-in fs-premium-card w-full p-6 text-center">
          <div className="fs-icon-tile mx-auto !h-14 !w-14 !rounded-2xl">
            <ShieldCheck className="h-7 w-7" strokeWidth={2} aria-hidden="true" />
          </div>
          <h1 id="home-guest-heading" className="mt-4 text-[22px] font-bold text-[var(--fs-text)]">
            {noProfile
              ? "كمّل بياناتك الأول"
              : rejected
                ? "طلب التفعيل اترفض"
                : suspended
                  ? "حسابك موقوف حاليًا"
                  : "حسابك بانتظار التفعيل"}
          </h1>
          <p className="mt-3 text-sm leading-7 text-[var(--fs-text-muted)]">
            {noProfile
              ? "لسه ما كمّلتش بياناتك. كمّل التسجيل عشان حسابك يتفعّل، وبعدها هتقدر تدوّر على رحلات وتنضم لمجموعات زمايلك."
              : rejected
                ? "طلب التفعيل ماتقبلش. راجع السبب في حسابك وارفع صورة أوضح لبطاقة الجامعة أو الكارنيه وهنراجعها تاني."
                : suspended
                  ? "حسابك موقوف حاليًا، فمش هتقدر تدوّر على رحلات أو تنضم لمجموعات دلوقتي."
                  : profile?.student_status === "pending_review"
                    ? "استلمنا بياناتك ومستند التوثيق، وبنراجعه دلوقتي. أول ما حسابك يتفعّل هتقدر تدوّر على رحلات وتنضم لمجموعات زمايلك."
                    : "ارفع صورة بطاقة الجامعة أو الكارنيه من حسابك عشان نراجعها ونفعّل حسابك."}
          </p>
          <Link
            href={noProfile ? "/onboarding" : "/profile"}
            className="tap mt-5 flex min-h-[52px] w-full items-center justify-center rounded-xl bg-[var(--fs-brand)] px-5 py-3.5 font-semibold text-[var(--fs-on-brand)]"
          >
            {noProfile
              ? "كمّل التسجيل"
              : rejected || (!suspended && profile?.student_status !== "pending_review")
                ? "ارفع صورة المستند"
                : "شوف حالة حسابك"}
          </Link>
        </section>
        {/* Install card on every home state (Taha 2026-12-11 screenshot:
            pending-activation home had no install card). */}
        <InstallCard variant="home" />
      </main>
    );
  }

  return (
    <main aria-labelledby="home-heading" className="mx-auto flex w-full max-w-[560px] flex-col space-y-3 px-4 pb-24 pt-4 md:pb-10">
      <PullRefreshIndicator
        pull={ptr.pull}
        refreshing={ptr.refreshing}
        manualFailed={ptr.manualFailed}
        hasSuccess={ptr.lastSuccessAt !== null}
      />
      {browse ? (
        <section aria-label="روابط الرجوع وإنشاء رحلة" className="flex items-center justify-between">
          <Link
            href="/home"
            className="tap inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[var(--fs-text-muted)]"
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
            className="tap inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--fs-brand)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--fs-on-brand)] shadow-sm transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
            إنشاء رحلة
          </Link>
        </section>
      ) : (
        <section aria-labelledby="home-heading" className="flex flex-col justify-start">
          {/* Taha-approved Gemini home design (#1543): campus route
              pill + gender-aware greeting. */}
          <p className="inline-flex items-center gap-2 self-start rounded-full border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-2.5 py-1 text-[11.5px] font-black text-[var(--fs-success-text)]">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--fs-success)] opacity-70 motion-reduce:animate-none" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--fs-success)]" />
            </span>
            جامعة هليوبوليس ← البيت
          </p>
          <h1 id="home-heading" className="mt-2.5 text-[26px] font-black leading-[1.25] text-[var(--fs-text)]">
            أهلاً {firstNameOf(profile?.full_name, "بيك")}،{" "}
            {profile?.gender === "female" ? "مروّحة" : "مروّح"} فين؟
          </h1>
          <p className="mt-1.5 text-[13.5px] leading-[1.6] text-[var(--fs-text-muted)]">
            {role === "loading"
              ? "بنجهّز صفحتك وبنتأكد من حالة حسابك…"
              : role === "guest"
                ? "شوف الرحلات الطالعة من الجامعة، وسجّل دخول بحساب طالب موثّق عشان تنضم أو تبدأ رحلة."
                : profile?.gender === "female"
                  ? "شوفي اللي طالع منطقتك دلوقتي أو افتحي جروب جديد مع زمايلك."
                  : "شوف اللي طالع منطقتك دلوقتي أو افتح جروب جديد مع زمايلك."}
          </p>
          {role === "driver_verified" && driverSubscriptionActive !== null ? (
            <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-bold">
              <span className={driverSubscriptionActive ? "text-[var(--fs-success-text)]" : "text-[var(--fs-brand-text)]"}>
                {driverSubscriptionActive
                  ? `سائق نشط${
                      driverSubscriptionDays !== null
                        ? driverSubscriptionDays <= 1
                          ? " • النهاردة آخر يوم"
                          : driverSubscriptionDays === 2
                            ? " • فاضل يومين"
                            : driverSubscriptionDays <= 10
                              ? ` • فاضل ${numberFormatter.format(driverSubscriptionDays)} أيام`
                              : ` • فاضل ${numberFormatter.format(driverSubscriptionDays)} يوم`
                        : ""
                    }`
                  : driverSubscriptionCancelRequested
                    ? "طلب إلغاء اشتراكك قيد المراجعة"
                    : driverSubscriptionPendingProof
                      ? "إثبات دفعك قيد المراجعة — متدفعش تاني"
                      : !driverPublishable(driverEligibility)
                        ? driverEligibility && !driverEligibility.studentVerified
                          ? "حسابك كطالب لسه متوثّقش — كمّل التوثيق"
                          : driverEligibility?.vehicleStatus === null
                            ? "حساب السواق جاهز — ضيف عربيتك للتوثيق"
                            : driverEligibility?.vehicleStatus === "rejected"
                              ? "توثيق عربيتك اترفض — عدّل البيانات"
                              : "عربيتك قيد المراجعة — الاشتراك بيفتح بعد ما التوثيق يخلص"
                        : "عربيتك موثّقة — اشتراكك مش مفعّل"}
              </span>
              <Link
                href={
                  !driverSubscriptionActive &&
                  !driverSubscriptionCancelRequested &&
                  !driverSubscriptionPendingProof &&
                  !driverPublishable(driverEligibility)
                    ? driverEligibility && !driverEligibility.studentVerified
                      ? "/profile"
                      : "/driver/vehicles"
                    : "/driver/subscription"
                }
                className="tap inline-flex min-h-[44px] items-center font-bold text-[var(--fs-brand-text)] underline underline-offset-[3px]"
              >
                {driverSubscriptionActive
                  ? "إدارة الاشتراك"
                  : driverSubscriptionCancelRequested ||
                      driverSubscriptionPendingProof
                    ? "شوف حالة الاشتراك"
                    : !driverPublishable(driverEligibility)
                      ? driverEligibility && !driverEligibility.studentVerified
                        ? "توثيق حساب الطالب"
                        : driverEligibility?.vehicleStatus === null
                          ? "إضافة عربية"
                          : driverEligibility?.vehicleStatus === "rejected"
                            ? "تعديل"
                            : "التفاصيل"
                      : "فعّل اشتراك الشهر بـ ٢٠٠ جنيه"}
              </Link>
            </p>
          ) : null}
          {activeGroup ? (
            <Link
              href={`/trips/${activeGroup.id}/${
                activeGroup.tripMode === "driver_carpool" &&
                (activeGroup.status === "boarding" ||
                  activeGroup.status === "in_progress")
                  ? "meetup"
                  : activeGroup.tripMode === "driver_carpool" &&
                      activeGroup.status === "completed"
                    ? "summary"
                    : "lobby"
              }`}
              className="tap fs-pop-in mt-4 flex items-center gap-3 rounded-[22px] border border-[var(--fs-success-border)] bg-[var(--fs-surface)] p-3.5 shadow-[var(--fs-shadow-card)]"
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[15px] font-black text-[var(--fs-text)]">
                  <span className="relative flex h-2 w-2 shrink-0">
                    {activeGroup.status !== "completed" ? (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--fs-success)] opacity-70 motion-reduce:animate-none" />
                    ) : null}
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--fs-success)]" />
                  </span>
                  <span className="truncate">
                  {activeGroup.status === "locked"
                    ? `رحلتك لـ ${activeGroup.destination} اتأكدت ✓`
                    : activeGroup.status === "boarding"
                      ? activeGroup.tripMode === "driver_carpool"
                        ? `التجمع بدأ لـ ${activeGroup.destination}`
                        : `اتجمعتوا لـ ${activeGroup.destination} ✓`
                      : activeGroup.status === "in_progress"
                        ? activeGroup.isCreator
                          ? `رحلتك لـ ${activeGroup.destination} شغّالة`
                          : `إنت في الطريق لـ ${activeGroup.destination}`
                        : activeGroup.status === "completed"
                          ? `مشوار ${activeGroup.destination} خلص`
                          : `إنت في جروب رايح ${activeGroup.destination}`}
                  </span>
                  {formatDepartureTime(activeGroup.departureStart) ? (
                    <span className="shrink-0 rounded-md bg-[var(--fs-surface-alt)] px-1.5 py-0.5 text-[10.5px] font-black text-[var(--fs-text-muted)]">
                      {formatDepartureTime(activeGroup.departureStart)}
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 flex items-center gap-2">
                  <span
                    className="flex items-center gap-1"
                    aria-label={`${numberFormatter.format(Math.max(0, activeGroup.totalSeats - activeGroup.seatsAvailable))} من ${numberFormatter.format(activeGroup.totalSeats)} مقاعد`}
                  >
                    {Array.from({ length: activeGroup.totalSeats }, (_, i) =>
                      i < activeGroup.totalSeats - activeGroup.seatsAvailable ? (
                        <span
                          key={i}
                          aria-hidden="true"
                          className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--fs-brand)] text-[10px] font-black text-[var(--fs-on-brand)]"
                        >
                          {i === 0 ? nameInitial(profile?.full_name, "ط") : ""}
                        </span>
                      ) : (
                        <span
                          key={i}
                          aria-hidden="true"
                          className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-[var(--fs-border)] text-[9px] text-[var(--fs-text-subtle)]"
                        >
                          +
                        </span>
                      ),
                    )}
                  </span>
                  <span className="text-[12px] font-bold text-[var(--fs-text-muted)]">
                    {activeGroup.seatsAvailable > 0
                      ? `فاضل ${numberFormatter.format(activeGroup.seatsAvailable)} ${activeGroup.seatsAvailable === 1 ? "مكان" : activeGroup.seatsAvailable === 2 ? "مكانين" : "أماكن"}`
                      : "المقاعد اكتملت"}
                  </span>
                </span>
                <span className="mt-0.5 block text-[13px] leading-5 text-[var(--fs-text-muted)]">
                  {activeGroup.status === "locked"
                    ? "دوس افتح اللوبي"
                    : activeGroup.status === "boarding"
                      ? activeGroup.tripMode !== "driver_carpool"
                        ? "دوس افتح اللوبي والشات"
                        : activeGroup.isCreator
                          ? "دوس اعرض كود الركوب"
                          : "دوس أكّد وصولك والكود"
                      : activeGroup.status === "in_progress"
                        ? activeGroup.tripMode !== "driver_carpool"
                          ? "دوس افتح اللوبي والشات"
                          : activeGroup.isCreator
                            ? "دوس لمتابعة الركاب"
                            : "دوس لمتابعة الرحلة"
                        : activeGroup.status === "completed"
                          ? activeGroup.isCreator &&
                            activeGroup.tripMode === "driver_carpool"
                            ? "دوس شوف ملخص المشوار وتقييمات الركاب"
                            : activeGroup.tripMode === "driver_carpool"
                              ? "دوس احسب نصيبك وقيّم"
                              : "دوس افتح اللوبي"
                          : activeGroup.seatsAvailable > 0
                            ? activeGroup.seatsAvailable === 1
                              ? "لسه بنتجمّع — فاضل مكان واحد، دوس للشات"
                              : activeGroup.seatsAvailable === 2
                                ? "لسه بنتجمّع — فاضل مكانين، دوس للشات"
                                : `لسه بنتجمّع — فاضل ${numberFormatter.format(activeGroup.seatsAvailable)} ${activeGroup.seatsAvailable <= 10 ? "أماكن" : "مكان"}، دوس للشات`
                            : "المقاعد اكتملت ولسه التأكيد — دوس للشات"}
                </span>
              </span>
              <span className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[14px] bg-[var(--fs-success-bg)] px-3.5 text-[12.5px] font-black text-[var(--fs-success-text)]">
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                الشات
              </span>
            </Link>
          ) : null}
          {/* Repeat-last-trip (#816): one tap into a prefilled, editable
              form. Hidden while a live group card is up (starting a
              second trip would only hit the one-active-trip guard) and
              absent entirely for first-time students. Only the zone
              (and meetup point) carry over — never a stale time,
              seats, or price. */}
          {repeatTrip && !activeGroup ? (
            <Link
              href={buildRepeatHref(repeatTrip, {
                driverMode: role === "driver_verified",
              })}
              className="tap fs-pop-in mt-5 flex min-h-[44px] items-center gap-3 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface)] p-4 shadow-[var(--fs-shadow-card)]"
            >
              <span className="fs-icon-tile shrink-0">
                <RotateCcw className="h-[22px] w-[22px]" strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-semibold text-[var(--fs-text)]">
                  كرّر مشوارك لـ{repeatTrip.destination}
                </span>
                <span className="mt-0.5 block text-[13px] leading-5 text-[var(--fs-text-muted)]">
                  {repeatTrip.meetupName
                    ? `من الجامعة • نقطة المقابلة اللي فاتت: ${repeatTrip.meetupName} — دوس وأكّد التفاصيل`
                    : "من الجامعة لنفس منطقتك — دوس وأكّد التفاصيل"}
                </span>
              </span>
              <ArrowLeft className="h-5 w-5 shrink-0 text-[var(--fs-text-muted)]" strokeWidth={2.2} aria-hidden="true" />
            </Link>
          ) : null}
          {/* Taha-approved Gemini home design (#1543): stacked
              actions — big orange find-ride card, create row, then
              the driver strip (back on home per the approved
              design, reversing its 2026-12-20 removal; shown to
              riders who can still register a car). */}
          <div className="fs-stagger mt-4 space-y-3">
            <Link
              href="/home?browse=1"
              className="tap group relative block w-full overflow-hidden rounded-[26px] bg-[image:var(--fs-brand-grad)] p-5 text-start text-[var(--fs-on-brand)] shadow-[var(--fs-brand-shadow)]"
            >
              <span className="flex items-center justify-between">
                <span className="flex h-11 w-11 items-center justify-center rounded-[15px] bg-[color-mix(in_srgb,var(--fs-on-brand)_12%,transparent)]">
                  <Search className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--fs-on-brand)_12%,transparent)] px-3 py-1 text-[11.5px] font-black">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  رحلات طالعة دلوقتي
                </span>
              </span>
              <span className="mt-5 flex items-end justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-[22px] font-black leading-tight">
                    دوّر على رحلة
                  </span>
                  <span className="mt-1 block text-[12.5px] font-bold leading-snug opacity-80">
                    {profile?.user_id
                      ? "شوف زمايلك والسواقين الموثّقين اللي مروّحين على خطك"
                      : "رحلات طالعة من الجامعة — الانضمام بعد تسجيل الدخول"}
                  </span>
                </span>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[15px] bg-[var(--fs-text)] text-[var(--fs-brand)] transition-transform group-hover:-translate-x-1">
                  <ChevronLeft className="h-5 w-5" strokeWidth={2.6} aria-hidden="true" />
                </span>
              </span>
            </Link>
            <Link
              href={
                role === "driver_verified"
                  ? "/commute/new?mode=drive"
                  : "/commute/new"
              }
              className="tap group flex w-full items-center justify-between gap-3 rounded-[22px] border border-[var(--fs-border)] bg-[var(--fs-surface)] p-4 text-start shadow-[var(--fs-shadow-card)]"
            >
              <span className="flex min-w-0 items-center gap-3.5">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] border border-[var(--fs-brand)] bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
                  {role === "driver_verified" ? (
                    <Car className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Plus className="h-6 w-6" strokeWidth={2.5} aria-hidden="true" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block text-[16.5px] font-black leading-snug text-[var(--fs-text)]">
                    {role === "driver_verified" ? "انشر رحلة بعربيتك" : "إنشاء رحلة"}
                  </span>
                  <span className="mt-0.5 block truncate text-[12.5px] font-semibold text-[var(--fs-text-muted)]">
                    {role === "driver_verified"
                      ? driverSubscriptionPendingProof
                        ? "إثبات دفعك قيد المراجعة — النشر بيفتح بعد تفعيل الاشتراك"
                        : driverSubscriptionCancelRequested
                          ? "طلب إلغاء اشتراكك قيد المراجعة — راجع حالة الاشتراك قبل النشر"
                          : !driverPublishable(driverEligibility)
                            ? "كمّل توثيق حسابك وعربيتك الأول عشان تنشر رحلاتك"
                            : driverSubscriptionActive === false
                              ? "فعّل اشتراكك الأول عشان تنشر رحلاتك"
                              : "الأجرة كلها ليك ١٠٠٪ كاش — من غير نسبة"
                      : role === "guest"
                        ? "سجّل دخول بحساب طالب موثّق الأول عشان تبدأ جروب"
                        : role === "loading"
                          ? "بنجهّز حسابك…"
                          : "افتح جروب ٤ أماكن على خطك وزمايلك ينضموا ليك"}
                  </span>
                </span>
              </span>
              <ChevronLeft
                className="h-5 w-5 shrink-0 text-[var(--fs-text-subtle)] transition-transform group-hover:-translate-x-1"
                aria-hidden="true"
              />
            </Link>
            {role === "rider" ? (
              <Link
                href="/driver/vehicles"
                className="tap flex w-full items-center justify-between gap-3 rounded-[20px] border border-[var(--fs-border)] bg-[var(--fs-surface)] px-4 py-3.5 text-start shadow-[var(--fs-shadow-card)]"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-[var(--fs-surface-alt)] text-[var(--fs-brand-text)]">
                    <Car className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-black text-[var(--fs-text)]">
                        عندك عربية؟ غطّي بنزينك
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--fs-orange-soft)] px-2 py-0.5 text-[10px] font-black text-[var(--fs-brand-text)]">
                        ٠٪ عمولة
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] font-semibold text-[var(--fs-text-muted)]">
                      ١٠٠٪ من الأجرة كاش ليك • اشتراك ٢٠٠ ج/شهر
                    </span>
                  </span>
                </span>
                <ChevronLeft className="h-4 w-4 shrink-0 text-[var(--fs-text-subtle)]" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </section>
      )}

      {!browse && role === "driver_pending" ? (
        <section aria-labelledby="home-driver-pending-heading" className="fs-pop-in rounded-[16px] border border-[var(--fs-warning-border)] bg-[var(--fs-warning-bg)] p-5 text-[var(--fs-warning-text)]">
          <p id="home-driver-pending-heading" className="font-extrabold">طلبك كسائق قيد المراجعة</p>
          <p className="mt-1 text-sm leading-6">
            أول ما يتوافق عليه كمّل توثيق عربيتك لو لسه مخلصش وفعّل اشتراكك
            الشهري، وبعدها تنزّل رحلاتك وقت ما تكون طالع من الجامعة.
          </p>
        </section>
      ) : null}
      {!browse ? <InstallCard variant="home" /> : null}
      {browse ? (
        <section
          aria-label="بحث الرحلات المتاحة"
          className="flex flex-col items-center pt-2"
        >
          {/* Taha (2026-12-10): «زي الابلكيشنز شير ات لما يدور على أجهزة…
              وتكون فاضية من كل ده وفيها زي سونار والرحلات المتاحة» — the
              search page is an empty sonar screen: rings pulse out from
              the logo and available trips pop in around it like
              discovered devices. No search box, no zone pills, no filter
              chips, no cards list. */}
          {/* No role="img" here: the trip bubbles inside are buttons and must stay reachable. */}
          <div className="fs-radar">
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
                const inner =
                  visibleTrips.length <= 2
                    ? [
                        { left: 68, top: 30 },
                        { left: 32, top: 70 },
                      ][index]
                    : null;
                const left =
                  inner?.left ??
                  Math.min(
                    68,
                    Math.max(32, 50 + Math.cos(angle) * radius * 50),
                  );
                const top =
                  inner?.top ??
                  Math.min(
                    79,
                    Math.max(21, 50 + Math.sin(angle) * radius * 50),
                  );
                const isDriverTrip = trip.trip_mode === "driver_carpool";
                return (
                  <button
                    type="button"
                    key={trip.id}
                    onClick={() => void openTripCard(trip)}
                    className={`fs-radar-bubble tap ${isDriverTrip ? "fs-radar-bubble-driver" : "fs-radar-bubble-student"}`}
                    style={{
                      left: `${left}%`,
                      top: `${top}%`,
                      animationDelay: `${index * 140}ms`,
                    }}
                    aria-label={`${profile?.user_id && trip.creator_id === profile.user_id ? "رحلتك إنت — " : ""}${isDriverTrip ? "رحلة سائق" : "جروب طلبة"} — ${trip.destination_label ?? "مشوار من الجامعة"} — ${seatsLabel(trip.seats_available)}${isDriverTrip && trip.price_per_seat_egp ? ` — الكرسي بـ ${moneyFormatter.format(trip.price_per_seat_egp)} جنيه كاش عند الوصول` : ""} — بداية موعد التحرك ${formatDeparture(trip.departure_window_start)} — آخر موعد للانضمام ${formatDeparture(trip.departure_window_end)}${trip.gender_policy === "female_only" ? " — بنات بس" : trip.gender_policy === "male_only" ? " — ولاد بس" : ""}`}
                  >
                    <span className="flex items-center gap-1.5 text-start">
                      <span
                        className={`fs-radar-icon-box !h-7 !w-7 ${isDriverTrip ? "fs-radar-icon-box-driver" : "fs-radar-icon-box-student"}`}
                        aria-hidden="true"
                      >
                        {isDriverTrip ? (
                          <Car className="h-4 w-4" strokeWidth={2.4} />
                        ) : (
                          <Users className="h-4 w-4" strokeWidth={2.4} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate text-[12px] font-black leading-4 text-[var(--fs-text)]">
                          {trip.destination_label ?? "مشوار من الجامعة"}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] font-bold leading-3.5 text-[var(--fs-text-muted)] tabular-nums">
                          {isDriverTrip && trip.price_per_seat_egp ? (
                            <>
                              <span className="font-black text-[var(--fs-brand-text)]">
                                {moneyFormatter.format(trip.price_per_seat_egp)} ج كاش
                              </span>
                              {" • "}
                            </>
                          ) : null}
                          {isDriverTrip
                            ? compactSeatsLabel(trip.seats_available)
                            : `تقسيم مشوار • ${compactSeatsLabel(trip.seats_available)}`}
                        </span>
                      </span>
                      <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-[var(--fs-text-subtle)]" strokeWidth={2.4} aria-hidden="true" />
                    </span>
                  </button>
                );
              })}
          </div>

          <div aria-live="polite" className="mt-5 text-center">
            {error ? (
              <>
                <p role="alert" className="text-sm font-bold text-[var(--fs-danger)]">{error}</p>
                <p className="mt-1 text-[13px] font-bold text-[var(--fs-text-muted)]">
                  البحث هيحاول تاني لوحده كل ٢٠ ثانية طول ما الصفحة ظاهرة قدامك
                </p>
                <button
                  type="button"
                  onClick={() => void ptr.refresh()}
                  className="tap mt-3 min-h-[44px] rounded-full bg-[var(--fs-brand)] px-5 py-2 text-sm font-black text-[var(--fs-on-brand)]"
                >
                  جرّب تاني
                </button>
              </>
            ) : loading ? (
              <>
                <p className="text-[16px] font-black text-[var(--fs-text)]">
                  بندوّر على رحلات متاحة…
                </p>
                <p className="mt-1 text-[13px] font-bold text-[var(--fs-text-muted)]">
                  البحث بيحدّث نفسه كل ٢٠ ثانية طول ما الصفحة ظاهرة قدامك، وبيحدّث على طول أول ما ترجع لها
                </p>
              </>
            ) : visibleTrips.length === 0 ? (
              <>
                <p className="text-[17px] font-black text-[var(--fs-text)]">
                  {previewMode
                    ? "الرحلات مش ظاهرة في وضع المعاينة"
                    : tripsHasMore
                      ? "لسه ملقيناش رحلة مناسبة ليك في اللي فحصناه"
                      : profile?.user_id
                        ? role === "driver_verified"
                          ? "مفيش رحلات مناسبة ليك دلوقتي — انشر رحلة على خطك من فوق"
                          : "مفيش رحلات مناسبة ليك دلوقتي — ابدأ جروب لمنطقتك من فوق"
                        : "مفيش رحلات ظاهرة دلوقتي"}
                </p>
                <p className="mx-auto mt-1.5 max-w-[300px] text-[13.5px] font-bold leading-6 text-[var(--fs-text-muted)]">
                  {previewMode
                    ? "دي نسخة معاينة من غير بيانات حقيقية، فالبحث مش هيعرض رحلات فعلية ولا هتقدر تبدأ جروب منها دلوقتي."
                    : tripsHasMore
                      ? "فحصنا أول رحلات حسب بداية موعد التحرك ولسه في رحلات بمواعيد أبعد ما اتفحصتش — البحث بيحدّث كل ٢٠ ثانية وممكن تظهرلك رحلة لو اللي قبلها اكتملت أو موعدها عدّى، أو ابدأ إنت رحلة على خطك."
                      : profile?.user_id
                        ? role === "driver_verified"
                          ? "انشر إنت رحلة على خطك من فوق، وزمايلك اللي مروّحين نفس الاتجاه ممكن يلاقوك هنا في البحث."
                          : "ابدأ إنت جروب على خطك من فوق، وزمايلك اللي مروّحين نفس الاتجاه ممكن يلاقوك هنا في البحث."
                        : "سجّل دخول بحساب طالب موثّق عشان تنضم لرحلة أو تبدأ جروب على خطك، وزمايلك اللي مروّحين نفس الاتجاه ممكن يلاقوك هنا في البحث."}
                </p>
              </>
            ) : (
              <p className="text-[15px] font-black text-[var(--fs-text)]">
                {sonarCaption(trips.length, visibleTrips.length, tripsHasMore)}
              </p>
            )}
            {previewMode ? (
              <p className="mt-2 text-xs font-bold text-[var(--fs-brand-text)]">
                وضع المعاينة — الباك إند مش متوصّل، فمفيش رحلات حقيقية بتتعرض هنا دلوقتي.
              </p>
            ) : null}
          </div>
        {cardTrip ? (
          <div
            ref={cardDialogRef}
            data-dialog-root
            style={{ zIndex: 70 }}
            className="fixed inset-0 flex items-end justify-center bg-[var(--fs-scrim)]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sonar-card-title"
            onClick={() => setCardTrip(null)}
          >
            {/* Max-height + internal scroll + pinned join footer
                (Gemini 2026-12-15): a 6-seat car (7 slots, 2 rows)
                plus wrapped chips/error used to push «انضم للرحلة»
                off-screen. 85dvh keeps backdrop visible; header and
                footer stay fixed, only the middle scrolls. */}
            <div
              className="fs-pop-in flex max-h-[85dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-[30px] border-t border-[var(--fs-border)] bg-[var(--fs-surface)] shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="shrink-0 px-5 pb-3 pt-3">
              <div className="fs-sheet-handle mb-4" aria-hidden="true" />
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="sonar-card-title" className="text-[20px] font-bold leading-snug text-[var(--fs-text)]">
                    رايحين <span dir="auto">{cardTrip.destination_label ?? "مشوار من الجامعة"}</span>
                  </h2>
                  <p className="mt-1 text-sm font-bold text-[var(--fs-text-muted)]">
                    {cardMeetup ? `التجمع من ${cardMeetup} • ` : ""}
                    موعد التحرك من {formatDeparture(cardTrip.departure_window_start)} — آخر موعد للانضمام {formatDeparture(cardTrip.departure_window_end)}{" "}
                    <JoinCountdown windowEnd={cardTrip.departure_window_end} />
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCardTrip(null)}
                  aria-label="اقفل الكارت"
                  className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-alt)] text-[var(--fs-text)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 pt-1">
              <div className="flex flex-wrap gap-2">
                {cardTrip.trip_mode === "driver_carpool" ? (
                  <>
                    <span className="fs-trust-chip fs-trust-chip-brand">
                      <Car className="h-4 w-4" aria-hidden="true" /> رحلة سائق
                    </span>
                    <span className="fs-trust-chip fs-trust-chip-verified">
                      <BadgeCheck className="h-4 w-4" aria-hidden="true" /> سائق موثّق وقت النشر وبيتراجع وقت الحجز
                    </span>
                  </>
                ) : (
                  <span className="fs-trust-chip fs-trust-chip-verified">
                    <Users className="h-4 w-4" aria-hidden="true" /> جروب طلبة
                  </span>
                )}
                {cardTrip.trip_mode === "driver_carpool" &&
                cardTrip.price_per_seat_egp ? (
                  <span className="rounded-full bg-[var(--fs-surface-alt)] px-3 py-1 text-xs font-bold text-[var(--fs-text-muted)]">
                    الكرسي بـ {moneyFormatter.format(cardTrip.price_per_seat_egp)} ج.م كاش
                  </span>
                ) : null}
                <span className="rounded-full bg-[var(--fs-surface-alt)] px-3 py-1 text-xs font-bold text-[var(--fs-text-muted)]">
                  {seatsLabel(cardTrip.seats_available)}
                </span>
                {cardTrip.gender_policy === "female_only" ||
                cardTrip.gender_policy === "male_only" ? (
                  <span className="rounded-full bg-[var(--fs-violet-bg)] px-3 py-1 text-xs font-black text-[var(--fs-violet-text)]">
                    {cardTrip.gender_policy === "female_only" ? "بنات بس" : "ولاد بس"}
                  </span>
                ) : (
                  <span className="rounded-full bg-[var(--fs-surface-alt)] px-3 py-1 text-xs font-bold text-[var(--fs-text-muted)]">
                    مفتوحة للكل
                  </span>
                )}
              </div>

              {/* Driver trust card (#952): who you are riding with,
                  verified badges, real rating/trips — before joining.
                  Plate/phone never shown here. */}
              {cardTrip.trip_mode === "driver_carpool" &&
              cardMembers?.some((member) => member.role === "driver") ? (
                <div className="mt-4">
                  {cardMembers
                    .filter((member) => member.role === "driver")
                    .slice(0, 1)
                    .map((driver) => (
                      <DriverTrustCard
                        key={driver.user_id}
                        name={driver.full_name || "سائق FareShare"}
                        faculty={driver.faculty}
                        avatarUrl={cardAvatarUrls[driver.user_id] ?? null}
                        vehicleLabel={driver.vehicle_label}
                        vehicleNote="رقم اللوحة بيظهر بعد ما تنضم"
                        ratingAvg={driver.rating_avg}
                        ratingCount={driver.rating_count}
                        completedTrips={driver.completed_driver_trips}
                        studentVerified={driver.student_verified}
                        driverVerified={driver.driver_verified}
                        vehicleVerified={driver.vehicle_verified}
                      />
                    ))}
                </div>
              ) : null}

              {/* Members: 4 slots exactly, filled with avatar + name. */}
              <div className="mt-5 flex flex-wrap items-start justify-center gap-4">
                {cardMembersError ? (
                  <div className="flex w-full flex-col items-center justify-center text-center">
                    <p className="py-4 text-sm font-bold text-[var(--fs-text-muted)]">
                      معرفناش نجيب أعضاء المجموعة دلوقتي.
                      {profile?.user_id
                        ? ""
                        : " جرّب تاني، وتسجيل الدخول بحساب طالب موثّق مطلوب عشان تنضم للمجموعة."}
                    </p>
                    <button
                      type="button"
                      onClick={() => void openTripCard(cardTrip)}
                      className="tap mt-1 min-h-[44px] rounded-full bg-[var(--fs-brand)] px-4 py-2 text-sm font-black text-[var(--fs-on-brand)]"
                    >
                      جرّب تاني
                    </button>
                  </div>
                ) : cardMembers === null ? (
                  <div className="flex gap-4 py-2" role="status" aria-label="بنجهّز أعضاء الجروب">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="flex w-[68px] flex-col items-center gap-2">
                        <div className="fs-skeleton h-16 w-16 !rounded-full" />
                        <div className="fs-skeleton h-3 w-12" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    {cardMembers.flatMap((member, memberIndex) =>
                      Array.from({
                        length: Math.max(1, member.seats_reserved || 1),
                      }).map((_, seatIndex) => (
                        <div
                          key={`${member.user_id}-${seatIndex}`}
                          className="flex w-[68px] flex-col items-center text-center"
                        >
                          <div
                            className={`flex h-16 w-16 items-center justify-center overflow-hidden rounded-full text-[22px] font-black ring-2 ring-[color-mix(in_srgb,var(--fs-brand)_35%,transparent)] ${
                              [
                                "bg-[var(--fs-brand)] text-[var(--fs-on-brand)]",
                                "bg-[var(--fs-success)] text-[var(--fs-on-success)]",
                                "bg-[var(--fs-avatar-amber)] text-[var(--fs-on-brand)]",
                                "bg-[var(--fs-avatar-slate)] text-[var(--fs-on-avatar-slate)]",
                              ][memberIndex % 4]
                            }`}
                            aria-hidden="true"
                          >
                            {seatIndex > 0 ? (
                              "+"
                            ) : cardAvatarUrls[member.user_id] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={cardAvatarUrls[member.user_id]}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              nameInitial(member.full_name, "؟")
                            )}
                          </div>
                          <p dir="auto" className="mt-1.5 w-full truncate text-xs font-black text-[var(--fs-text)]">
                            {seatIndex > 0
                              ? "معاه حد"
                              : firstNameOf(member.full_name, "طالب معانا")}
                          </p>
                          {seatIndex === 0 &&
                          (member.role === "split_host" || member.role === "driver") ? (
                            <span className="mt-0.5 rounded-full bg-[var(--fs-orange-soft)] px-2 py-px text-[10px] font-black text-[var(--fs-brand-text)]">
                              {member.role === "driver" ? "السائق" : "المنشئ"}
                            </span>
                          ) : null}
                        </div>
                      )),
                    )}
                    {/* Empty places = seats_available in both modes: on a
                        driver trip total_seats counts passenger seats only
                        and the driver's own slot must not eat one. */}
                    {Array.from({
                      // Gemini Hydrogen 2026-12-16: circles must match
                      // actual capacity — ride_split is 4 students;
                      // driver_carpool is the driver + passenger seats
                      // (total_seats), never a phantom empty seat.
                      length: Math.max(
                        0,
                        Math.min(
                          cardTrip.seats_available,
                          (cardTrip.trip_mode === "driver_carpool"
                            ? 1 + (cardTrip.total_seats || 3)
                            : 4) -
                            cardMembers.reduce(
                              (sum, member) =>
                                sum + Math.max(1, member.seats_reserved || 1),
                              0,
                            ),
                        ),
                      ),
                    }).map((_, index) => (
                      <div
                        key={`card-empty-${index}`}
                        className="flex w-[68px] flex-col items-center text-center"
                      >
                        <div
                          className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-dashed border-[var(--fs-border)] text-lg font-black text-[var(--fs-text-muted)]"
                          aria-hidden="true"
                        >
                          ؟
                        </div>
                        <p className="mt-1.5 text-xs font-bold text-[var(--fs-text-muted)]">
                          مكان فاضي
                        </p>
                      </div>
                    ))}
                  </>
                )}
              </div>

              <p className="mt-4 text-center text-[12px] font-bold leading-5 text-[var(--fs-text-muted)]">
                {cardTrip.trip_mode === "driver_carpool"
                  ? "لوحة عربيته بتظهر لأعضاء الرحلة بس بعد ما تنضم، ورقم موبايله مبيظهرش لحد. وتوثيق السائق وعربيته بيتراجع تاني قبل ما حجزك يتم."
                  : "التنسيق جوه شات الرحلة بعد ما تنضم — رقم موبايلك مبيظهرش لحد."}
              </p>
              {cardError ? (
                <p ref={cardErrorRef} role="alert" className="mt-4 rounded-xl bg-[var(--fs-danger-bg)] px-3 py-2 text-center text-sm font-semibold text-[var(--fs-danger-text)]">
                  {cardError}
                </p>
              ) : null}
              {switchFromTripId ? (
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={cardJoining}
                    onClick={() => void joinFromCard(switchFromTripId)}
                    className="tap flex-1 rounded-2xl bg-[var(--fs-brand)] px-4 py-3 text-[15px] font-black text-[var(--fs-on-brand)] transition active:scale-[0.98] disabled:opacity-60"
                  >
                    {cardJoining ? "بنبدّل…" : "بدّل للمشوار ده"}
                  </button>
                  <Link
                    href={`/trips/${switchFromTripId}/lobby`}
                    className="tap flex flex-1 items-center justify-center rounded-2xl border border-[var(--fs-border)] px-4 py-3 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.98]"
                  >
                    ارجع لمشواري الحالي
                  </Link>
                </div>
              ) : null}

              </div>
              <div className="shrink-0 border-t border-[var(--fs-border)] bg-[var(--fs-surface)] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 shadow-[var(--fs-shadow-bar)]">
              {profile?.user_id &&
              (cardTrip.creator_id === profile.user_id ||
                cardMembers?.some((member) => member.user_id === profile.user_id)) ? (
                <Link
                  href={`/trips/${cardTrip.id}/lobby`}
                  className="tap flex w-full items-center justify-center rounded-2xl bg-[var(--fs-brand)] px-5 py-4 text-lg font-black text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition-transform hover:bg-[var(--fs-brand-hover)] active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--fs-surface)]"
                >
                  إنت في المجموعة — ادخل الشات
                </Link>
              ) : profile?.user_id ? (
                <>
                <p className="mb-2 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">
                  {cardTrip.trip_mode === "driver_carpool"
                    ? cardTrip.price_per_seat_egp
                      ? "سعر الكرسي كاش عند الوصول، ومفيش دفع أونلاين هنا."
                      : "سعر الكرسي مش ظاهر هنا — ما تنضمش غير لو متفق على السعر مع السائق."
                    : "جروب طلبة: حصتك من تكلفة المشوار بتتفقوا عليها مع المنظم، وبتدفعها كاش عند الوصول."}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void (cardTrip.seats_available <= 0
                      ? joinWaitlistFromCard()
                      : joinFromCard())
                  }
                  disabled={
                    cardJoining || waitlistJoinedTripId === cardTrip.id
                  }
                  aria-busy={cardJoining}
                  className="tap flex w-full items-center justify-center rounded-2xl bg-[var(--fs-brand)] px-5 py-4 text-lg font-black text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition-transform hover:bg-[var(--fs-brand-hover)] active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--fs-surface)] disabled:opacity-60"
                >
                  {cardJoining
                    ? "لحظة…"
                    : waitlistJoinedTripId === cardTrip.id
                      ? "إنت في قائمة الانتظار — هنبلّغك لو فضي مكان"
                      : cardTrip.seats_available <= 0
                        ? "اكتملت — بلّغني لو فضي مكان"
                      : cardTrip.trip_mode === "driver_carpool"
                      ? cardTrip.price_per_seat_egp
                        ? `انضم للرحلة (${moneyFormatter.format(cardTrip.price_per_seat_egp)} ج كاش عند الوصول)`
                        : "انضم للرحلة"
                      : "انضم للجروب"}
                </button>
                </>
              ) : (
                <Link
                  href="/auth?mode=signin&redirect=%2Fhome%3Fbrowse%3D1"
                  className="tap flex w-full items-center justify-center rounded-2xl bg-[var(--fs-brand)] px-5 py-4 text-lg font-black text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition-transform hover:bg-[var(--fs-brand-hover)] active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--fs-surface)]"
                >
                  سجّل دخول بحساب طالب موثّق وانضم
                </Link>
              )}
              {/* Invite classmates (#829): the sheet only opens on
                  joinable trips, and the button re-checks status /
                  seats / window itself, so it disappears honestly
                  if the trip fills or expires while the sheet is
                  open. Destination + window + link only. */}
              <ShareTripButton
                className="mt-3"
                tripId={cardTrip.id}
                destinationLabel={cardTrip.destination_label}
                departureWindowStart={cardTrip.departure_window_start}
                departureWindowEnd={cardTrip.departure_window_end}
                status={cardTrip.status}
                seatsAvailable={cardTrip.seats_available}
                genderPolicy={cardTrip.gender_policy}
              />
              </div>
            </div>
          </div>
        ) : null}
        </section>
      ) : null}
    </main>
  );
}

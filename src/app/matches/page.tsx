'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Car, ChevronLeft, Clock3, Compass, GraduationCap, Plus, Radar, ShieldCheck, User, Users, Wallet, X } from 'lucide-react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { getDb, getLiveSessionUserId } from '@/lib/backend';
import JoinCountdown from '@/components/JoinCountdown';
import { useUserRole } from '@/lib/useUserRole';
import { useDialogA11y } from '@/lib/useDialogA11y';
import { useAuthIdentityInvalidation } from '@/lib/useAuthIdentityInvalidation';
import { usePolling } from '@/lib/usePolling';
import { sonarSeatSlots } from '@/lib/seat-slots';
import { haptic } from '@/lib/haptics';
import { nameInitial } from '@/lib/display-name';
import { generateBoardingPin } from '@/lib/boarding-pin';
import DriverTrustCard from '@/components/DriverTrustCard';
import { AVATAR_URL_REFRESH_MS, getAvatarUrl } from '@/lib/upload';
import { useToast } from '@/components/Toast';
import {
  PullRefreshIndicator,
  usePullToRefresh,
} from '@/components/PullToRefresh';
import { isOffline, offlineActionMessage } from '@/lib/offline';
import { errorCode } from '@/lib/safe-error-log';
import { parseAlreadyActiveTripId } from '@/lib/one-active-trip';
import {
  normalizeDigits,
  parseSeatPrice,
  previewFareTotal,
  SEAT_PRICE_MAX_EGP,
} from '@/lib/normalize-digits';
import {
  driverGateSubscription,
  subscriptionIsActive,
  type DriverGateState,
  type DriverSubscription,
} from '@/lib/driver-subscription';

type TripMode = 'driver_carpool' | 'rider_split';

type OfferVehicle = {
  id: string;
  driver_id: string;
  make: string;
  model: string;
  model_year: number;
  color: string;
  plate_number: string;
  max_passenger_seats: number;
};

type IntentRecord = {
  id: string;
  campus_id: string;
  user_id: string;
  status: string | null;
  preferred_mode: string | null;
  destination_label: string;
  destination_point: string | null;
  departure_window_start: string;
  departure_window_end: string;
  expires_at: string | null;
  seats_needed: number | null;
  gender_policy: string | null;
  max_wait_minutes: number | null;
};

type MatchRow = {
  trip_id: string;
  score: number;
  seats_available: number;
  departure_window_start: string;
  price_per_seat_egp: number | null;
  destination_label: string;
  trip_mode: TripMode;
  // Enriched after the RPC (find_matching_trips does not return these):
  // join deadline (departure_window_end) for the countdown chip, plus
  // gender badge + seat circles + car make/color for the info sheet.
  departure_window_end?: string | null;
  // Plate/phone/docs are NEVER fetched here — plate shows in the lobby
  // only after joining.
  gender_policy?: string | null;
  total_seats?: number | null;
  vehicle_label?: string | null;
  driver_name?: string | null;
  driver_faculty?: string | null;
  // Driver trust card (#952): rating is null until real ratings exist.
  driver_avatar_key?: string | null;
  driver_rating_avg?: number | string | null;
  driver_rating_count?: number | null;
  driver_completed_trips?: number | null;
  driver_student_verified?: boolean | null;
  driver_verified?: boolean | null;
  vehicle_verified?: boolean | null;
  // #993: first letter per occupied seat, creator first.
  seat_initials?: string[] | null;
};

type MeetupPointRow = {
  id: string;
  campus_id: string;
  name: string;
  landmark_hint: string | null;
};

function readPreviewIntent(intentId: string): IntentRecord {
  const start = new Date(Date.now() + 15 * 60 * 1000);
  const end = new Date(start.getTime() + 30 * 60 * 1000);

  // Preview identity is pinned here (#1293): nothing writes a stored
  // preview intent, and a stale fareshare_preview_intent left by a
  // previous user on a shared device must never override user_id /
  // campus_id / status. Sign-out paths clear the legacy key.
  return {
    id: intentId,
    campus_id: 'preview-campus',
    user_id: 'preview-user',
    status: 'searching',
    preferred_mode: 'rider_split',
    destination_label: 'مدينة نصر — الحي السابع',
    destination_point: 'POINT(31.3400 30.0511)',
    departure_window_start: start.toISOString(),
    departure_window_end: end.toISOString(),
    expires_at: null,
    seats_needed: 1,
    gender_policy: 'any',
    max_wait_minutes: 15,
  };
}

function createPreviewMatches(intent: IntentRecord): MatchRow[] {
  return [
    {
      trip_id: 'preview-trip-driver',
      score: 94,
      seats_available: 2,
      departure_window_start: intent.departure_window_start,
      departure_window_end: intent.departure_window_end,
      price_per_seat_egp: 55,
      destination_label: 'مدينة نصر — الحي السابع',
      trip_mode: 'driver_carpool',
      gender_policy: 'any',
      total_seats: 3,
      vehicle_label: 'هيونداي إلنترا فضي',
      seat_initials: ['أ', 'س'],
      driver_name: 'كريم سامح',
      driver_faculty: 'هندسة',
      driver_rating_avg: 4.9,
      driver_rating_count: 37,
      driver_completed_trips: 52,
      driver_student_verified: true,
      driver_verified: true,
      vehicle_verified: true,
    },
    {
      trip_id: 'preview-trip-split',
      score: 82,
      seats_available: 3,
      departure_window_start: new Date(
        new Date(intent.departure_window_start).getTime() + 10 * 60 * 1000,
      ).toISOString(),
      departure_window_end: new Date(
        new Date(intent.departure_window_end).getTime() + 10 * 60 * 1000,
      ).toISOString(),
      price_per_seat_egp: 40,
      destination_label: 'مصر الجديدة — روكسي',
      trip_mode: 'rider_split',
      gender_policy: 'any',
      total_seats: 4,
      vehicle_label: null,
    },
  ];
}

function savePreviewTrip(trip: Record<string, unknown>) {
  // Never persist a boarding PIN or share token (#1283): no reader of
  // this key exists, and a secret must not outlive the session on a
  // shared device. Strip centrally so future call sites stay safe.
  const persisted = { ...trip };
  delete persisted.boarding_pin;
  delete persisted.share_token;
  window.localStorage.setItem(
    'fareshare_preview_trip',
    JSON.stringify(persisted),
  );
}

function formatDeparture(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'معاد التحرك مش ظاهر دلوقتي';
  }

  // Campus departure is a Cairo wall-clock time (see HomeClient).
  return new Intl.DateTimeFormat('ar-EG', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Africa/Cairo',
  }).format(date);
}

const arabicNumberFormatter = new Intl.NumberFormat('ar-EG');

function formatArabicNumber(value: number) {
  return arabicNumberFormatter.format(value);
}

function formatSeatCount(count: number) {
  if (count === 1) {
    return 'مكان واحد';
  }
  if (count === 2) {
    return 'مكانين';
  }
  return `${formatArabicNumber(count)} أماكن`;
}

function MatchesContent() {
  const router = useRouter();
  const toast = useToast();
  const searchParams = useSearchParams();
  const intentId = searchParams.get('intent') ?? '';

  const [intent, setIntent] = useState<IntentRecord | null>(null);
  const [matches, setMatches] = useState<MatchRow[]>([]);
  const [previewMode, setPreviewMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Provenance of the `error` above: the same state carries the LOAD error
  // (loadMatches generic branch) AND the action errors (reserveSeat /
  // startSplitLobby catches). A silent radar sweep that reaches a resolved
  // outcome proves the load error stale and must clear it — but it must
  // never clear an action error, the action genuinely failed. This ref is
  // true only while the showing error is the load error.
  const loadErrorRef = useRef(false);
  // Round 21: a pending (unverified) student reaches real matches — the
  // matcher is SECURITY DEFINER — but reserve_trip_seat raises 'Account
  // not verified'. The old generic "seat full" message hid the real cause;
  // this banner names it and points at the profile instead.
  const [verificationBlock, setVerificationBlock] = useState(false);
  // Issue #954: when reserve hits already_active_trip, offer the same
  // one-tap atomic switch home/lobby offer instead of a message only.
  const [switchOffer, setSwitchOffer] = useState<{
    fromTripId: string;
    match: MatchRow;
  } | null>(null);
  const [requestMissing, setRequestMissing] = useState(false);
  // The loaded intent is no longer 'searching' (consumed by a reserve, or ended).
  const [requestEnded, setRequestEnded] = useState(false);
  // A searching intent is still terminal once its expiry/window has passed.
  const [requestExpired, setRequestExpired] = useState(false);
  // The intent row was unreadable AND the live session is gone: the request
  // exists, only the session ended. Separate from requestMissing (genuinely
  // no such intent, or another user's) so the message + sign-in link render
  // instead of the "no request" section.
  const [sessionExpired, setSessionExpired] = useState(false);
  const [reservingId, setReservingId] = useState<string | null>(null);
  // Sonar info sheet: store only the id and derive the row from `matches`
  // so the 20s radar refresh updates seats/price live, and the sheet
  // closes by itself if the trip disappears from the results.
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const [startingLobby, setStartingLobby] = useState(false);
  const { role, profile } = useUserRole();

  // Round 17 — driver offer state. Until this round there was NO way to
  // create a driver_carpool trip from the UI at all (the only trips insert
  // was the rider_split lobby): a verified driver tapping "اعرض مشوار"
  // ended on an empty matches screen. The summary page already prices
  // driver_carpool trips as seats × price_per_seat_egp, so only the
  // creation step was missing.
  // One car per driver (Taha, 2026-12-10): the offer uses the driver's
  // single verified car — there is no vehicle picker.
  const [offerVehicle, setOfferVehicle] = useState<OfferVehicle | null>(null);
  const [offerVehicleError, setOfferVehicleError] = useState(false);
  // Publishability truth for the gate remedy: the verified-only query
  // made pending/rejected/inactive cars all read as "no verified car",
  // and student_status was never checked, so the gate pitched the
  // 200 EGP subscription (and opened the form) for a driver who
  // cannot publish. null = not loaded yet / no car (status only).
  const [offerCarStatus, setOfferCarStatus] = useState<string | null>(null);
  const [offerStudentStatus, setOfferStudentStatus] =
    useState<string>('unknown');
  // Subscription gate (mirrors /commute/new): the offer form only opens
  // with an active monthly subscription — an unsubscribed driver used to
  // fill seats/price and hit the DB guard's generic rejection.
  const [offerSub, setOfferSub] = useState<DriverSubscription | null>(null);
  const [offerGateState, setOfferGateState] =
    useState<DriverGateState>('inactive');
  const [offerSubError, setOfferSubError] = useState(false);
  const [offerVehicleReload, setOfferVehicleReload] = useState(0);
  const [offerLoading, setOfferLoading] = useState(false);
  const [offerSeats, setOfferSeats] = useState('3');
  const [offerPrice, setOfferPrice] = useState('');
  const [offering, setOffering] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  // Reserve / start-split / driver-offer are mutually exclusive ways to
  // spend the same intent, but each button only disabled on its own busy
  // flag — on a slow network the user could tap reserve, then start a
  // split lobby or driver offer while it was still in flight. Both
  // handlers ran, both could router.push, and the DB one-active-trip
  // guard rejected the loser only after the winner committed, grafting
  // its error over a success. One synchronous owner-token lock (Gemini
  // 3.1 Pro GO-WITH-EDITS) admits exactly one action; a second tap is
  // silently ignored. Identity invalidation resets the busy flags and
  // drops the lock for the new account — the owner token means the old
  // handler's finally can never release a lock the new account took.
  const anyActionBusy = reservingId !== null || startingLobby || offering;
  const actionLockRef = useRef<symbol | null>(null);
  function acquireActionLock(): symbol | null {
    if (actionLockRef.current !== null) return null;
    const token = Symbol('matches-action');
    actionLockRef.current = token;
    return token;
  }
  function releaseActionLock(token: symbol) {
    if (actionLockRef.current === token) actionLockRef.current = null;
  }

  // silent=true is the radar auto-refresh: it must not flash the loading
  // spinner, wipe banners, or blank the current results on a transient
  // failure — it only swaps in fresher matches (or a real state change
  // like the intent no longer searching).
  const loadSeqRef = useRef(0);
  // Handler epoch: bumped on cross-tab identity change so in-flight
  // reserve/lobby/offer handlers from the previous account cannot
  // navigate, graft errors, or clear busy flags for the new account.
  const identityEpochRef = useRef(0);
  // Driver-offer gate silent refresh (commute/new + subscription-card
  // #267 pattern): seq/in-flight dedupe focus+visibility bursts and keep
  // stale loads from committing; seatsTouched stops a silent refresh
  // from resetting seats the driver already picked.
  const offerGateSeqRef = useRef(0);
  const offerGateInFlightRef = useRef(0);
  const offerGateVehicleRef = useRef<OfferVehicle | null>(null);
  const offerSeatsTouchedRef = useRef(false);
  const loadMatches = useCallback(async (silent = false): Promise<boolean | null> => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    if (!silent) {
      setLoading(true);
      setError(null);
      loadErrorRef.current = false;
      setVerificationBlock(false);
      setRequestMissing(false);
      setRequestEnded(false);
      setRequestExpired(false);
      setSessionExpired(false);
    }

    // A silent sweep that reaches a resolved outcome (fresh results, or a
    // terminal intent state) proves the earlier load error stale: the
    // server answered, so "couldn't reach the results" is false. A silent
    // sweep that FAILS must not clear it — the banner is the only trace of
    // the failed load.
    const clearStaleLoadError = () => {
      if (silent && loadErrorRef.current) {
        setError(null);
        loadErrorRef.current = false;
      }
    };

    if (!intentId) {
      setIntent(null);
      setMatches([]);
      setPreviewMode(false);
      setRequestMissing(true);
      setLoading(false);
      return null;
    }

    const db = getDb();

    if (!db) {
      const previewIntent = readPreviewIntent(intentId);
      setPreviewMode(true);
      setIntent(previewIntent);
      setMatches(createPreviewMatches(previewIntent));
      setLoading(false);
      return null;
    }

    setPreviewMode(false);

    try {
      const { data: intentData, error: intentError } = await db
        .from('commute_intents')
        .select('*')
        .eq('id', intentId)
        .maybeSingle();

      if (stale()) return null;
      if (intentError) {
        throw intentError;
      }
      if (!intentData) {
        setIntent(null);
        setMatches([]);
        // The SELECT just succeeded with 0 rows (no intentError), so the
        // network works — reading the live session here is safe (PR #56
        // rationale, not the rejected PR #52 bare-catch check). Rows are
        // never deleted, so 0 rows with a live session means the intent
        // never existed or belongs to another user (RLS hides it):
        // requestMissing stays honest there. Null session → the request
        // exists, only the session ended.
        const liveSessionUserId = await getLiveSessionUserId();
        if (stale()) return null;
        if (liveSessionUserId == null) {
          setSessionExpired(true);
        } else {
          setRequestMissing(true);
        }
        clearStaleLoadError();
        return true;
      }

      const currentIntent = intentData as unknown as IntentRecord;
      setIntent(currentIntent);

      // The RPC only accepts searching intents: reserve_trip_seat flips the
      // intent to 'matched' on success, so a consumed intent (reserve in
      // another tab, or back-navigation after a successful reserve) must
      // never reach find_matching_trips — it would raise and land in the
      // generic "refresh" error although no refresh can fix it.
      if (currentIntent.status !== "searching") {
        setMatches([]);
        setRequestEnded(true);
        clearStaleLoadError();
        return true;
      }

      // A searching status is not enough once the request's own time is up.
      // This runs for silent sweeps too, so the radar can transition the page.
      // Earliest of the two: expires_at is window_end+2h, but actions
      // already reject after departure_window_end, so either passing
      // makes the request terminal.
      const intentExpiresAt = [currentIntent.expires_at, currentIntent.departure_window_end]
        .filter(Boolean)
        .sort()[0];
      const intentExpiresAtTime = intentExpiresAt
        ? new Date(intentExpiresAt).getTime()
        : Number.NaN;
      if (
        Number.isFinite(intentExpiresAtTime) &&
        intentExpiresAtTime <= Date.now()
      ) {
        // Issue #955: actually expire the row in the database (not
        // just hide it) so it stops holding the one-searching-intent
        // index and blocking the next request. Best-effort here: the
        // expired screen already shows, and commute/new retries.
        void db.rpc('expire_my_searching_intent', {
          p_intent_id: currentIntent.id,
        });
        setMatches([]);
        setRequestExpired(true);
        clearStaleLoadError();
        return true;
      }

      const { data, error: matchError } = await db.rpc(
        'find_matching_trips',
        { p_intent_id: intentId },
      );

      if (stale()) return null;
      if (matchError) {
        throw matchError;
      }

      const rpcMatches = (data ?? []) as unknown as MatchRow[];
      // Best-effort enrichment for the sonar sheet (gender badge, seat
      // circles, driver first name/faculty, car make/model/color).
      // find_matching_trips returns none of these, and direct reads
      // cannot work pre-join: user_profiles/vehicles RLS is own/admin
      // only (the old code even queried a non-existent `profiles`
      // table, so this was dead in prod). get_trip_sheet_enrichment
      // is the narrow SECURITY DEFINER path — matching/window-open
      // trips only, snapshot make/model/color, never plate/phone.
      // Any failure just omits those lines; never blocks matches.
      let enriched = rpcMatches;
      if (rpcMatches.length > 0) {
        try {
          const tripIds = rpcMatches.map((m) => m.trip_id);
          // Join deadline for the countdown chip (#928): trips is
          // readable pre-join by verified students; best-effort.
          const [{ data: enrichRows }, { data: windowRows }] =
            await Promise.all([
              db.rpc('get_trip_sheet_enrichment', { p_trip_ids: tripIds }),
              db
                .from('trips')
                .select('id,departure_window_end')
                .in('id', tripIds),
            ]);
          if (stale()) return null;
          const enrichById = new Map(
            ((enrichRows ?? []) as unknown as Array<{
              trip_id: string;
              gender_policy: string | null;
              total_seats: number | null;
              vehicle_label: string | null;
              driver_name: string | null;
              driver_faculty: string | null;
              driver_avatar_key: string | null;
              driver_rating_avg: number | string | null;
              driver_rating_count: number | null;
              driver_completed_trips: number | null;
              driver_student_verified: boolean | null;
              driver_verified: boolean | null;
              vehicle_verified: boolean | null;
              seat_initials: string[] | null;
            }>).map((row) => [row.trip_id, row]),
          );
          const windowEndById = new Map(
            ((windowRows ?? []) as unknown as Array<{
              id: string;
              departure_window_end: string | null;
            }>).map((row) => [row.id, row.departure_window_end]),
          );
          enriched = rpcMatches.map((m) => {
            const row = enrichById.get(m.trip_id);
            return {
              ...m,
              departure_window_end: windowEndById.get(m.trip_id) ?? null,
              ...(row
                ? {
                    gender_policy: row.gender_policy,
                    total_seats: row.total_seats,
                    vehicle_label: row.vehicle_label,
                    driver_name: row.driver_name,
                    driver_faculty: row.driver_faculty,
                    driver_avatar_key: row.driver_avatar_key,
                    driver_rating_avg: row.driver_rating_avg,
                    driver_rating_count: row.driver_rating_count,
                    driver_completed_trips: row.driver_completed_trips,
                    driver_student_verified: row.driver_student_verified,
                    driver_verified: row.driver_verified,
                    vehicle_verified: row.vehicle_verified,
                    seat_initials: row.seat_initials,
                  }
                : {}),
            };
          });
        } catch {
          enriched = rpcMatches;
        }
      }
      if (stale()) return null;
      setMatches(enriched);
      clearStaleLoadError();
      return true;
    } catch (caughtError) {
      if (stale()) return null;
      // find_matching_trips raises 'Commute intent not found, not owned by
      // the caller, or not searching' when the intent stopped searching
      // between the load above and this call (another tab reserved in the
      // meantime). The thrown value is the raw PostgREST error object, so
      // read the code + message off it directly — instanceof Error is dead here.
      const errorCode =
        typeof caughtError === "object" &&
        caughtError !== null &&
        "code" in caughtError
          ? String((caughtError as { code?: unknown }).code ?? "")
          : "";
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : typeof caughtError === "object" &&
              caughtError !== null &&
              "message" in caughtError
            ? String((caughtError as { message?: unknown }).message ?? "")
            : "";

      const outcome = classifyMatchesLoadError({
        errorCode,
        errorMessage: message,
      });
      if (outcome === 'malformedId') {
        // A malformed ?intent= value (e.g. /matches?intent=abc) fails the
        // intent SELECT on the UUID PK with PostgREST 400 code 22P02 — the
        // same shape PR #125 classified in the lobby. There is no such
        // request, so the honest state is requestMissing (no-request
        // section + «ابدأ مشوار جديد» link), not a futile «حدّث الصفحة».
        setIntent(null);
        setMatches([]);
        setRequestMissing(true);
        clearStaleLoadError();
      } else if (outcome === 'notSearching') {
        setMatches([]);
        setRequestEnded(true);
        clearStaleLoadError();
      } else if (!silent) {
        setMatches([]);
        setError('مش قادرين نوصل لنتائج المطابقة دلوقتي. جرّب تحدّث الصفحة.');
        loadErrorRef.current = true;
      }
      // Silent refresh + transient failure: keep showing the last good
      // results; the next sweep retries in 20s. Either way this fetch
      // failed, so freshness must not move (#814); the classified
      // terminal outcomes above proved the real state instead.
      return outcome === 'malformedId' || outcome === 'notSearching'
        ? true
        : false;
    } finally {
      if (!silent && !stale()) {
        setLoading(false);
      }
    }
  }, [intentId]);

  const ptrRef = useRef<ReturnType<typeof usePullToRefresh> | null>(null);

  // Cross-tab sign-out / account switch: clear the previous account's
  // intent, matches and driver-offer car (plate included) immediately,
  // discard in-flight loads, then reload under the live session — the
  // previous user's intent resolves to the honest missing/session
  // state instead of staying on screen.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    setIntent(null);
    setMatches([]);
    setPreviewMode(false);
    setError(null);
    loadErrorRef.current = false;
    setVerificationBlock(false);
    setRequestMissing(false);
    setRequestEnded(false);
    setRequestExpired(false);
    setSessionExpired(false);
    setReservingId(null);
    // The switch offer is per-account (home #1503 sibling):
    // switchButtons render inside any later error banner, so left set
    // the new account's unrelated error resurrects the previous
    // account's switch buttons + lobby link.
    setSwitchOffer(null);
    setSelectedTripId(null);
    setStartingLobby(false);
    actionLockRef.current = null;
    offerGateSeqRef.current += 1;
    offerGateInFlightRef.current = 0;
    offerGateVehicleRef.current = null;
    offerSeatsTouchedRef.current = false;
    setOfferVehicle(null);
    setOfferVehicleError(false);
    setOfferCarStatus(null);
    setOfferStudentStatus('unknown');
    setOfferSub(null);
    setOfferGateState('inactive');
    setOfferSubError(false);
    setOfferLoading(false);
    setOfferSeats('3');
    setOfferPrice('');
    setOffering(false);
    setOfferError(null);
    ptrRef.current?.resetFreshness();
    void ptrRef.current?.refreshInitial();
  });

  // Radar sweep (same 20s cadence as the /home sonar, Taha 2026-12-10):
  // the empty state promises «البحث شغّال، وممكن حد يظهر على خطك في أي
  // لحظة» — without this the page never re-checked and the claim was
  // false. Paused while an action is in flight or the tab is hidden.
  // Shared poller (#939): 20s cadence, failure backoff with jitter,
  // zero requests offline/hidden, immediate resume online. Routed
  // through the pull-to-refresh coordinator (#814) so a tick landing
  // mid-pull joins that fetch; paused while an action is in flight
  // (canRun gate, not a failure).
  usePolling(() => ptrRef.current?.refreshSilently() ?? true, {
    intervalMs: 20000,
    enabled:
      Boolean(intent) &&
      intent?.status === 'searching' &&
      !previewMode &&
      !requestExpired,
    canRun: () => reservingId === null && !startingLobby && !offering,
  });

  // Load the driver's verified car + subscription state when this is a
  // driver offer intent (same gate reader as /commute/new). Keyed on the
  // intent's primitive fields, NOT the intent object: the 20s radar poll
  // replaces the intent object every sweep, which used to re-run this
  // load each time — flashing the loading state over the offer form and
  // resetting the seats the driver had picked.
  const offerIntentUserId =
    intent?.preferred_mode === 'driver_carpool' ? intent.user_id : null;
  const loadOfferGate = useCallback(
    async (silent = false): Promise<boolean> => {
      if (!offerIntentUserId || role !== 'driver_verified') {
        if (!silent) {
          offerGateVehicleRef.current = null;
          setOfferVehicle(null);
          setOfferVehicleError(false);
          setOfferCarStatus(null);
          setOfferStudentStatus('unknown');
          setOfferSub(null);
          setOfferGateState('inactive');
          setOfferSubError(false);
          setOfferLoading(false);
        }
        return true;
      }
      // Gemini GO-WITH-EDITS: never start (or commit) a silent refresh
      // while an action holds the lock; dedupe focus+visibility bursts.
      if (
        silent &&
        (actionLockRef.current !== null || offerGateInFlightRef.current !== 0)
      ) {
        return true;
      }
      const db = getDb();
      if (!db) {
        if (!silent) {
          setOfferVehicleError(false);
          setOfferSubError(false);
          setOfferLoading(false);
        }
        return false;
      }
      const seq = ++offerGateSeqRef.current;
      const epoch = identityEpochRef.current;
      const current = () =>
        seq === offerGateSeqRef.current && epoch === identityEpochRef.current;
      offerGateInFlightRef.current = seq;
      if (!silent) {
        // Never show another driver's car/subscription while this driver's loads.
        setOfferVehicle((prev) =>
          prev && prev.driver_id !== offerIntentUserId ? null : prev,
        );
        setOfferSub((prev) =>
          prev && prev.user_id !== offerIntentUserId ? null : prev,
        );
        setOfferLoading(true);
        setOfferVehicleError(false);
        setOfferSubError(false);
      }
      try {
        const [vehicleRes, subRes, profileRes] = await Promise.all([
          db
            .from('vehicles')
            .select(
              'id,driver_id,make,model,model_year,color,plate_number,max_passenger_seats,verification_status',
            )
            .eq('driver_id', offerIntentUserId)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(1),
          db
            .from('driver_subscriptions')
            .select('*')
            .eq('user_id', offerIntentUserId)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(8),
          db
            .from('user_profiles')
            .select('student_status')
            .eq('user_id', offerIntentUserId)
            .maybeSingle(),
        ]);
        if (!current()) return true;
        if (silent && actionLockRef.current !== null) return true;
        if (vehicleRes.error || subRes.error || profileRes.error) {
          throw vehicleRes.error ?? subRes.error ?? profileRes.error;
        }
        const anyCar =
          ((vehicleRes.data ?? [])[0] as
            | (OfferVehicle & { verification_status: string })
            | undefined) ?? null;
        setOfferCarStatus(anyCar?.verification_status ?? null);
        setOfferStudentStatus(
          (profileRes.data as { student_status?: string | null } | null)
            ?.student_status ?? 'missing',
        );
        const car =
          anyCar?.verification_status === 'verified' ? anyCar : null;
        const hadVehicle = offerGateVehicleRef.current !== null;
        offerGateVehicleRef.current = car;
        setOfferVehicle(car);
        if (car && (!silent || (!hadVehicle && !offerSeatsTouchedRef.current))) {
          setOfferSeats(
            String(Math.max(1, Math.min(3, car.max_passenger_seats))),
          );
        } else if (car) {
          // Capacity shrank in another tab while the gate was blocking
          // (decrease keeps verified): same clamp-down as commute/new,
          // so the offer never sits above the car's seats trapping the
          // driver in a range error. Empty/invalid typing is untouched.
          setOfferSeats((v) => {
            const parsed = Number(normalizeDigits(v));
            return Number.isInteger(parsed) && parsed > car.max_passenger_seats
              ? String(Math.max(1, car.max_passenger_seats))
              : v;
          });
        }
        // Gate truth, not one picked row: cancel-pending, future
        // renewal proof and confirmed future month each render
        // differently from the plain pay pitch (driverGateSubscription).
        const subRows = (subRes.data ?? []) as unknown as DriverSubscription[];
        const gate = driverGateSubscription(subRows);
        setOfferSub(gate.subscription);
        setOfferGateState(gate.state);
        setOfferVehicleError(false);
        setOfferSubError(false);
        return true;
      } catch {
        // Silent refresh keeps the last good gate state; next tick retries.
        if (!silent && current()) {
          setOfferVehicle(null);
          setOfferVehicleError(true);
          setOfferCarStatus(null);
          setOfferStudentStatus('unknown');
          setOfferSub(null);
          setOfferGateState('inactive');
          setOfferSubError(true);
        }
        return !current();
      } finally {
        if (offerGateInFlightRef.current === seq) {
          offerGateInFlightRef.current = 0;
        }
        if (!silent && current()) setOfferLoading(false);
      }
    },
    [offerIntentUserId, role],
  );

  // Pull-to-refresh coordinator (#814): initial load, 20s radar
  // sweep, pull gesture, and refresh button share one single-flight
  // gate; manual refresh uses the silent path so the sonar never
  // flashes its skeleton over existing results, and freshness stamps
  // only when a fetch actually succeeds.
  const ptr = usePullToRefresh({
    enabled:
      Boolean(intent) &&
      intent?.status === 'searching' &&
      !previewMode &&
      !requestExpired &&
      !requestEnded &&
      !sessionExpired,
    onRefresh: async (mode) => {
      if (mode === 'initial') return loadMatches(false);
      if (mode === 'silent') return loadMatches(true);
      const results = await Promise.all([
        loadMatches(true),
        intent?.preferred_mode === 'driver_carpool' &&
        role === 'driver_verified'
          ? loadOfferGate(true).then(() => null)
          : Promise.resolve(null),
      ]);
      return results[0];
    },
  });
  const { refreshInitial } = ptr;
  useEffect(() => {
    ptrRef.current = ptr;
  });
  useEffect(() => {
    void refreshInitial();
  }, [refreshInitial, intentId]);

  useEffect(() => {
    void loadOfferGate();
  }, [loadOfferGate, offerVehicleReload]);

  // While the offer gate is blocking (subscription not active or no
  // verified car), re-check silently: an admin proof confirmation, a
  // payment in another tab, or a car approval must unlock the offer
  // without a manual reload. Stops the moment the gate opens.
  const offerGateBlocking =
    Boolean(offerIntentUserId) &&
    role === 'driver_verified' &&
    !previewMode &&
    !offerLoading &&
    (!subscriptionIsActive(offerSub) ||
      !offerVehicle ||
      offerStudentStatus !== 'verified');
  // Shared poller (#939): 10s healthy cadence, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume on
  // online/visible/focus.
  usePolling(() => loadOfferGate(true), {
    intervalMs: 10_000,
    enabled: offerGateBlocking,
    refreshOnFocus: true,
  });

  const showNoRequestState = !intentId || requestMissing;

  // The trip + participant are already committed when this runs. Consuming the
  // intent is best-effort: a failed update must not block or fail that trip.
  async function consumeIntentAfterTripCreation(intentToConsume: IntentRecord) {
    try {
      const db = getDb();
      if (!db) return;

      const { error: consumeError } = await db
        .from('commute_intents')
        .update({ status: 'matched' })
        .eq('id', intentToConsume.id)
        .eq('user_id', intentToConsume.user_id)
        .eq('status', 'searching')
        .select('id');

      if (consumeError) {
        console.warn("commute_intent_consume_failed", errorCode(consumeError));
      }
    } catch (consumeError) {
      console.warn("commute_intent_consume_failed", errorCode(consumeError));
    }
  }

  async function reserveSeat(match: MatchRow, replaceTripId: string | null = null) {
    if (!intent) {
      return;
    }
    // Issue #812: offline join is a connection problem, not a full
    // trip. Preview mode (no db) stays local and unaffected.
    if (getDb() && isOffline()) {
      setError(offlineActionMessage('نضمّك للرحلة'));
      loadErrorRef.current = false;
      return;
    }
    const lockToken = acquireActionLock();
    if (!lockToken) return;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;

    setReservingId(match.trip_id);
    setError(null);
    if (!replaceTripId) setSwitchOffer(null);
    loadErrorRef.current = false;
    setVerificationBlock(false);

    try {
      const db = getDb();

      if (!db) {
        savePreviewTrip({
          id: match.trip_id,
          campus_id: intent.campus_id,
          creator_id: 'preview-host',
          trip_mode: match.trip_mode,
          vehicle_id:
            match.trip_mode === 'driver_carpool'
              ? 'preview-vehicle'
              : null,
          meetup_point_id: 'preview-meetup',
          destination_label: match.destination_label,
          destination_point: intent.destination_point,
          departure_window_start: match.departure_window_start,
          departure_window_end: intent.departure_window_end,
          max_wait_minutes: intent.max_wait_minutes ?? 15,
          total_seats: 4,
          seats_available: Math.max(
            0,
            Number(match.seats_available) - Number(intent.seats_needed ?? 1),
          ),
          gender_policy: intent.gender_policy ?? 'any',
          price_per_seat_egp: match.price_per_seat_egp,
          estimated_total_fare_egp:
            match.trip_mode === 'rider_split' ? 180 : null,
          actual_total_fare_egp: null,
          status: 'matching',
          boarding_pin: '1234',
          share_token: 'preview-share-token',
        });
      } else {
        const { error: reserveError } = await db.rpc('reserve_trip_seat', {
          p_trip_id: match.trip_id,
          p_seats: Number(intent.seats_needed ?? 1),
          p_intent_id: intent.id,
          p_dropoff_label: intent.destination_label,
          p_replace_trip_id: replaceTripId,
        });

        if (reserveError) {
          throw reserveError;
        }
      }

      if (stale()) return;
      if (db) {
        haptic('join');
        // Issue #936 slice 2: unified confirmation; provider lives in
        // the root layout so it survives the lobby navigation.
        toast.success('اتحجز مكانك');
      }
      router.push(`/trips/${encodeURIComponent(match.trip_id)}/lobby`);
    } catch (e) {
      if (stale()) return;
      setSwitchOffer(null);
      // Round 21: surface the real cause — an unverified account is not a
      // full seat. The RPC raises 'Account not verified or temporarily
      // restricted'; anything else keeps the generic message.
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      // PR #58 lobby pattern: the three new branches cover remaining reachable reserve_trip_seat messages.
      // Gender policy stays unclassified (matcher filters both ways); 'Insufficient seats' stays generic (seat is full).
      if (/Unauthorized|not owned by the caller/i.test(message)) {
        setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
      } else if (/departure window has ended/i.test(message)) {
        setError('وقت الانضمام للمشوار ده خلص. جرّب مشوار تاني أو حدّث النتائج.');
      } else if (/own trip/i.test(message)) {
        setError('دي رحلتك انت، مينفعش تنضم لمقعد فيها.');
      } else if (/driver_car_under_review/i.test(message)) {
        setError('عربية السائق مش موثّقة دلوقتي، فمش هينفع تحجز مكان في المشوار ده. دوّر على مشوار تاني.');
      } else if (/not verified|temporarily restricted/i.test(message)) {
        setVerificationBlock(true);
      } else if (/already_active_trip/i.test(message)) {
        const activeTripId = parseAlreadyActiveTripId(message);
        if (activeTripId && activeTripId !== match.trip_id) {
          setSwitchOffer({ fromTripId: activeTripId, match });
          setError('إنت حاجز في مشوار شغال دلوقتي، ومينفعش تحجز في مشوارين في نفس الوقت. تقدر تبدّل للمشوار ده، أو ترجع لمشوارك الحالي.');
        } else {
          setError('إنت حاجز في مشوار شغال دلوقتي، ومينفعش تحجز في مشوارين في نفس الوقت. شوف مشوارك الحالي في «رحلاتي».');
        }
      } else if (/already reserved/i.test(message)) {
        setError('إنت حاجز مكانك في الرحلة دي أصلًا. شوفها في «رحلاتي».');
      } else if (/removed_from_trip/i.test(message)) {
        setError('منظم المشوار شالك من الجروب ده، فمينفعش ترجعله. دوّر على مشوار تاني.');
      } else if (/intent_expired/i.test(message)) {
        setError('طلب المشوار ده وقته خلص. اعمل طلب جديد من صفحة «مشوار جديد».');
      } else if (/no longer searching/i.test(message)) {
        setError('طلب المشوار ده مبقاش شغال. شوف رحلتك في «رحلاتي» أو اعمل طلب جديد.');
      } else if (/no longer accepting/i.test(message)) {
        setError('الرحلة دي اكتملت أو قفلت خلاص.');
      } else if (/blocked user/i.test(message)) {
        setError('فيه حظر بينك وبين حد من أعضاء الرحلة، فمش هينفع تنضم ليها.');
      } else if (/gender policy/i.test(message)) {
        setError('اختيار مين يركب في المشوار ده مش مناسب لحسابك أو لطلبك، فمش هينفع تنضم ليه. حدّث النتائج ودوّر على مشوار تاني.');
      } else {
        setError('المكان ما اتاخدش. ممكن يكون اتملى، جرّب مشوار تاني أو حدّث النتائج.');
      }
    } finally {
      releaseActionLock(lockToken);
      if (!stale()) setReservingId(null);
    }
  }

  async function startSplitLobby() {
    if (!intent) {
      return;
    }
    // Issue #812: name the connection before publishing the trip.
    if (getDb() && isOffline()) {
      setError(offlineActionMessage('نفتح جروب الرحلة'));
      loadErrorRef.current = false;
      return;
    }
    const lockToken = acquireActionLock();
    if (!lockToken) return;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;

    const intentWindowEnded = !!intent.departure_window_end && new Date(intent.departure_window_end).getTime() < Date.now();
    if (intentWindowEnded) { setError('وقت طلب المشوار ده خلص. اعمل طلب مشوار جديد من صفحة «مشوار جديد».'); loadErrorRef.current = false; releaseActionLock(lockToken); return; }

    setStartingLobby(true);
    setError(null);
    loadErrorRef.current = false;
    setVerificationBlock(false);

    try {
      const db = getDb();
      const boardingPin = generateBoardingPin();
      // The host's own seats come from the intent (DB CHECK 1..3), same
      // clamp as the commute/new creation path — hardcoding 1 reserved /
      // 3 available over-advertised free seats for a host needing 2-3.
      const requestedHostSeats = Number(intent.seats_needed ?? 1);
      const hostSeats = Number.isFinite(requestedHostSeats)
        ? Math.min(Math.max(Math.trunc(requestedHostSeats), 1), 3)
        : 1;

      if (!db) {
        const previewTripId = `preview-split-${Date.now()}`;
        savePreviewTrip({
          id: previewTripId,
          campus_id: intent.campus_id,
          creator_id: intent.user_id || 'preview-user',
          trip_mode: 'rider_split',
          vehicle_id: null,
          meetup_point_id: 'preview-meetup',
          destination_label: intent.destination_label,
          destination_point: intent.destination_point,
          departure_window_start: intent.departure_window_start,
          departure_window_end: intent.departure_window_end,
          max_wait_minutes: intent.max_wait_minutes ?? 15,
          total_seats: 4,
          seats_available: 4 - hostSeats,
          gender_policy: intent.gender_policy ?? 'any',
          price_per_seat_egp: null,
          estimated_total_fare_egp: 200,
          actual_total_fare_egp: null,
          status: 'matching',
          boarding_pin: boardingPin,
          share_token: 'preview-share-token',
        });
        if (stale()) return;
        router.push(`/trips/${encodeURIComponent(previewTripId)}/lobby`);
        return;
      }

      const { data: pointData, error: pointError } = await db
        .from('campus_meetup_points')
        .select('id,campus_id,name,landmark_hint')
        .eq('campus_id', intent.campus_id)
        .eq('is_active', true)
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .limit(1);

      if (stale()) return;
      if (pointError) {
        throw pointError;
      }

      const meetupPoint =
        ((pointData ?? []) as unknown as MeetupPointRow[])[0] ?? null;

      if (!meetupPoint) {
        setError('لسه مفيش نقطة مقابلة مفعّلة لجامعتك، فمش هنقدر نفتح اللوبي دلوقتي.');
        return;
      }

      const { data: tripData, error: tripError } = await db
        .from('trips')
        .insert({
          campus_id: intent.campus_id,
          creator_id: intent.user_id,
          trip_mode: 'rider_split',
          vehicle_id: null,
          meetup_point_id: meetupPoint.id,
          destination_label: intent.destination_label,
          destination_point: intent.destination_point,
          departure_window_start: intent.departure_window_start,
          departure_window_end: intent.departure_window_end,
          max_wait_minutes: intent.max_wait_minutes ?? 15,
          total_seats: 4,
          seats_available: 4 - hostSeats,
          gender_policy: intent.gender_policy ?? 'any',
          price_per_seat_egp: null,
          estimated_total_fare_egp: null,
          actual_total_fare_egp: null,
          status: 'matching',
          // share_token omitted: server-generated (guard_trip_write + column DEFAULT).
          boarding_pin: boardingPin,
        })
        .select('id')
        .single();

      if (tripError) {
        throw tripError;
      }

      const createdTrip = tripData as { id: string } | null;
      if (!createdTrip?.id) {
        throw new Error('Missing trip id');
      }
      // Account switched after the trip insert: the participant insert
      // would run as the new account with the old user_id and the
      // orphan cleanup could not delete the old account's trip.
      if (stale()) return;

      const { error: participantError } = await db
        .from('trip_participants')
        .insert({
          trip_id: createdTrip.id,
          user_id: intent.user_id,
          role: 'split_host',
          status: 'confirmed',
          seats_reserved: hostSeats,
          dropoff_label: intent.destination_label,
        });

      if (participantError) {
          // trips_host_on_insert trigger (20261217101500) already created
          // the host/driver row atomically; a duplicate here is success.
          if (/duplicate|unique|conflict/i.test(String(participantError.message ?? "")) || participantError.code === "23505" || participantError.code === "WRITE_CONFLICT") {
            // fall through to lobby
          } else {
        if (stale()) return;
        // Round 18: never leave an orphaned trip behind when the host row
        // cannot be created — before the R18 migration added the missing
        // trip_participants INSERT policy, this failed for every rider and
        // the hostless trip stayed visible on /home.
        // تحقّق من حذف الرحلة فعليًا قبل رمي الخطأ الأصلي.
        const { data, error } = await db
          .from('trips')
          .delete()
          .eq('id', createdTrip.id)
          .select('id');
        if (error || !data || data.length === 0) {
          console.warn("orphan_trip_cleanup_failed");
        }
        throw participantError;
          }
      }

      if (stale()) return;
      await consumeIntentAfterTripCreation(intent);

      if (stale()) return;
      haptic('publish');
      toast.success('رحلتك اتنشرت');
      router.push(`/trips/${encodeURIComponent(createdTrip.id)}/lobby`);
    } catch (caughtError) {
      if (stale()) return;
      const caughtMessage = String(
        (caughtError as { message?: unknown } | null)?.message ?? "",
      );
      if (/already have an active trip/i.test(caughtMessage)) {
        setError('عندك رحلة فعالة بالفعل — خلّصها أو سيبها الأول وبعدين ابدأ لوبي جديد.');
      } else if (/trip_creation_rate_limited/i.test(caughtMessage)) {
        setError('عملت رحلات كتير في وقت قصير (الحد ١٠ رحلات في الساعة) — استنى شوية وبعدين جرّب تاني.');
      } else {
        // Session-expiry oracle (PR #55/#56 pattern, same as
        // startDriverOffer PR #70): the button renders from mount-time
        // intent/profile state, so a session expiring while the tab stays
        // open leaves the button visible and the trips insert fails RLS —
        // the stale verified snapshot then skips the verification branch
        // and the generic lies. Re-read the profile row first (a
        // successful round-trip proves the network works); only then
        // split on the live session id. The live-session read runs only
        // after a successful oracle round-trip that returned no row —
        // never a bare session check on a network error (PR #52). The
        // oracle also reads student_status live, so a re-upload after
        // mount still lands on the verification block.
        let outcome: SplitLobbyFailureOutcome = 'generic';
        const db = getDb();
        if (db) {
          try {
            const { data: oracle, error: oracleError } = await db
              .from('user_profiles')
              .select('user_id,student_status')
              .eq('user_id', intent.user_id)
              .maybeSingle();
            const oracleRow = oracle as {
              user_id?: string;
              student_status?: string | null;
            } | null;
            const oracleFailed = !!oracleError;
            const oracleRowExists = !!oracleRow;
            const liveSessionUserId =
              oracleFailed || oracleRowExists
                ? null
                : await getLiveSessionUserId();
            outcome = classifySplitLobbyFailure({
              oracleFailed,
              oracleRowExists,
              oracleStudentVerified: oracleRowExists
                ? oracleRow?.student_status === 'verified'
                : null,
              liveId: liveSessionUserId,
              mountId: intent.user_id,
              mountProfileNotVerified: Boolean(
                profile && profile.student_status !== 'verified'
              ),
            });
          } catch {
            outcome = 'generic';
          }
        }
        if (outcome === 'session') {
          setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
        } else if (outcome === 'verification') {
          setVerificationBlock(true);
        } else {
          setError('معرفناش نفتح اللوبي دلوقتي. حاول تاني بعد ثواني.');
        }
      }
    } finally {
      releaseActionLock(lockToken);
      if (!stale()) setStartingLobby(false);
    }
  }

type SplitLobbyFailureOutcome = 'session' | 'verification' | 'generic';

// Pure classifier for the startSplitLobby catch (oracle pattern,
// PRs #55/#56/#57, same as startDriverOffer PR #70): the trips insert
// fails RLS both when the caller is genuinely unverified AND when the
// session expired after mount (the button renders from mount-time
// intent/profile state, no focus re-check of the intent). The oracle
// re-read distinguishes them only together with the live session: an
// expired session cannot read its own profile row, so a missing row +
// a live session that is null/different from the mount-time id means
// the session is gone. Refinement over PR #70: the oracle also reads
// student_status live, so a re-upload after mount (live status
// pending_review, mount-time snapshot still 'verified') still lands on
// the verification block instead of the generic.
function classifySplitLobbyFailure(args: {
  oracleFailed: boolean;
  oracleRowExists: boolean;
  oracleStudentVerified: boolean | null;
  liveId: string | null;
  mountId: string;
  mountProfileNotVerified: boolean;
}): SplitLobbyFailureOutcome {
  if (args.oracleRowExists) {
    return args.oracleStudentVerified ? 'generic' : 'verification';
  }
  if (args.oracleFailed) return 'generic';
  if (args.liveId !== null && args.liveId === args.mountId) {
    return args.mountProfileNotVerified ? 'verification' : 'generic';
  }
  return 'session';
}

type DriverOfferFailureOutcome = 'session' | 'verification' | 'generic';

// Pure classifier for the startDriverOffer catch (oracle pattern,
// PRs #55/#56/#57): the trips insert fails RLS both when the caller is
// genuinely unverified AND when the session expired after mount (the
// offer button renders from mount-time role/profile state; useUserRole
// only re-checks on window focus). The oracle re-read distinguishes
// them only together with the live session (PR #56 pattern): an
// expired session cannot read its own profile row, so a missing row +
// a live session that is null/different from the mount-time id means
// the session is gone, while a missing row + the same live id means
// the row is genuinely unreadable for another reason. Refinement over
// PR #70's original oracle (PR #91 pattern): the oracle also reads
// student_status/driver_status live, so a re-upload after mount (live
// status pending_review, mount-time snapshot still 'verified') still
// lands on the verification block instead of the generic. Mount-time
// profile is only the fallback when the oracle read fails or returns
// no row with the same live id.
function classifyDriverOfferFailure(args: {
  oracleReadFailed: boolean;
  oracleRowExists: boolean;
  oracleStudentVerified: boolean | null;
  oracleDriverVerified: boolean | null;
  liveSessionUserId: string | null;
  mountUserId: string;
  profileNotVerified: boolean;
}): DriverOfferFailureOutcome {
  if (args.oracleRowExists) {
    return args.oracleStudentVerified === true &&
      args.oracleDriverVerified === true
      ? 'generic'
      : 'verification';
  }
  if (args.oracleReadFailed) {
    return args.profileNotVerified ? 'verification' : 'generic';
  }
  if (
    args.liveSessionUserId != null &&
    args.liveSessionUserId === args.mountUserId
  ) {
    return args.profileNotVerified ? 'verification' : 'generic';
  }
  return 'session';
}

type MatchesLoadErrorOutcome = 'malformedId' | 'notSearching' | 'generic';

// Pure classifier for the loadMatches catch (PR #125 pattern in the lobby):
// the intent SELECT runs .eq('id', intentId) on the commute_intents UUID
// PK with the raw ?intent= value, so a malformed link fails with PostgREST
// 400 code 22P02 «invalid input syntax for type uuid» — a permanent
// failure the generic «حدّث الصفحة» can never fix. That case is honestly
// "no such request" (requestMissing), not a load error. The /not searching/i
// branch is unchanged: find_matching_trips raises one combined message
// ('...not found, not owned by the caller, or not searching'), so the
// phrase always matches when the RPC rejects. 22P02 here can only come
// from the intent SELECT — the RPC is only reached after the SELECT
// succeeded, which proves intentId is a valid UUID.
function classifyMatchesLoadError(args: {
  errorCode: string;
  errorMessage: string;
}): MatchesLoadErrorOutcome {
  if (
    args.errorCode === '22P02' ||
    /invalid input syntax for type uuid/i.test(args.errorMessage)
  )
    return 'malformedId';
  if (/not searching/i.test(args.errorMessage)) return 'notSearching';
  return 'generic';
}

  async function startDriverOffer() {
    if (!intent) {
      return;
    }
    // Issue #812: name the connection before publishing the offer.
    if (getDb() && isOffline()) {
      setOfferError(offlineActionMessage('نعرض رحلتك'));
      return;
    }
    const lockToken = acquireActionLock();
    if (!lockToken) return;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;

    setOfferError(null);

    const intentWindowEnded = !!intent.departure_window_end && new Date(intent.departure_window_end).getTime() < Date.now();
    if (intentWindowEnded) { setOfferError('وقت طلب المشوار ده خلص. اعمل طلب مشوار جديد من صفحة «مشوار جديد».'); releaseActionLock(lockToken); return; }

    const vehicle = offerVehicle;

    if (!vehicle) {
      setOfferError('ضيف عربيتك ووثّقها الأول من صفحة عربيتي.');
      releaseActionLock(lockToken);
      return;
    }

    // Subscription gate at submit too (the form only renders unlocked,
    // but the month can roll over while the tab sits open). The DB
    // guard stays the backstop — see the catch mapping below.
    if (!subscriptionIsActive(offerSub)) {
      setOfferError(
        'اشتراكك الشهري مش شغال أو خلص. فعّله بـ ٢٠٠ جنيه من صفحة الاشتراك وبعدين اعرض رحلتك.',
      );
      releaseActionLock(lockToken);
      return;
    }

    const seats = Number(normalizeDigits(offerSeats));
    if (
      !Number.isFinite(seats) ||
      !Number.isInteger(seats) ||
      seats < 1 ||
      seats > vehicle.max_passenger_seats
    ) {
      setOfferError(
        `عدد المقاعد لازم يكون من ١ لـ ${formatArabicNumber(vehicle.max_passenger_seats)}.`,
      );
      releaseActionLock(lockToken);
      return;
    }

    const price = parseSeatPrice(offerPrice);
    if (price === null) {
      setOfferError('اكتب سعر الكرسي بالجنيه، وبحد أقصى رقمين بعد العلامة العشرية.');
      releaseActionLock(lockToken);
      return;
    }
    if (price <= 0) {
      setOfferError('اكتب سعر كرسي أكبر من صفر بالجنيه.');
      releaseActionLock(lockToken);
      return;
    }
    if (price > SEAT_PRICE_MAX_EGP) {
      setOfferError('سعر المقعد لازم يكون ٥٠٠٠ جنيه أو أقل.');
      releaseActionLock(lockToken);
      return;
    }

    setOffering(true);

    try {
      const db = getDb();
      const boardingPin = generateBoardingPin();

      if (!db) {
        const previewTripId = `preview-offer-${Date.now()}`;
        savePreviewTrip({
          id: previewTripId,
          campus_id: intent.campus_id,
          creator_id: intent.user_id || 'preview-user',
          trip_mode: 'driver_carpool',
          vehicle_id: vehicle.id,
          meetup_point_id: 'preview-meetup',
          destination_label: intent.destination_label,
          destination_point: intent.destination_point,
          departure_window_start: intent.departure_window_start,
          departure_window_end: intent.departure_window_end,
          max_wait_minutes: intent.max_wait_minutes ?? 15,
          total_seats: seats,
          seats_available: seats,
          gender_policy: intent.gender_policy ?? 'any',
          price_per_seat_egp: price,
          estimated_total_fare_egp: null,
          actual_total_fare_egp: null,
          status: 'matching',
          boarding_pin: boardingPin,
          share_token: 'preview-share-token',
        });
        if (stale()) return;
        router.push(`/trips/${encodeURIComponent(previewTripId)}/lobby`);
        return;
      }

      const { data: pointData, error: pointError } = await db
        .from('campus_meetup_points')
        .select('id,campus_id,name,landmark_hint')
        .eq('campus_id', intent.campus_id)
        .eq('is_active', true)
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .limit(1);

      if (stale()) return;
      if (pointError) {
        throw pointError;
      }

      const meetupPoint =
        ((pointData ?? []) as unknown as MeetupPointRow[])[0] ?? null;

      if (!meetupPoint) {
        setOfferError('لسه مفيش نقطة مقابلة مفعّلة لجامعتك، فمش هنقدر نعرض الرحلة دلوقتي.');
        return;
      }

      // Round 18: the trips insert policy requires a verified driver — the
      // UI only shows this offer to driver_verified users, so RLS accepts
      // it. The driver is also inserted as a participant row (role
      // 'driver'): without it the driver cannot read/send lobby chat and
      // has no ownParticipant in /meetup, because the chat policies require
      // an active participant row (live-proven in R18).
      const { data: tripData, error: tripError } = await db
        .from('trips')
        .insert({
          campus_id: intent.campus_id,
          creator_id: intent.user_id,
          trip_mode: 'driver_carpool',
          vehicle_id: vehicle.id,
          meetup_point_id: meetupPoint.id,
          destination_label: intent.destination_label,
          destination_point: intent.destination_point,
          departure_window_start: intent.departure_window_start,
          departure_window_end: intent.departure_window_end,
          max_wait_minutes: intent.max_wait_minutes ?? 15,
          total_seats: seats,
          seats_available: seats,
          gender_policy: intent.gender_policy ?? 'any',
          price_per_seat_egp: price,
          estimated_total_fare_egp: null,
          actual_total_fare_egp: null,
          status: 'matching',
          // share_token omitted: server-generated (guard_trip_write + column DEFAULT).
          boarding_pin: boardingPin,
        })
        .select('id')
        .single();

      if (tripError) {
        throw tripError;
      }

      const createdTrip = tripData as { id: string } | null;
      if (!createdTrip?.id) {
        throw new Error('Missing trip id');
      }
      if (stale()) return;

      const { error: driverParticipantError } = await db
        .from('trip_participants')
        .insert({
          trip_id: createdTrip.id,
          user_id: intent.user_id,
          role: 'driver',
          status: 'confirmed',
          seats_reserved: 1,
          dropoff_label: intent.destination_label,
        });

      if (driverParticipantError) {
          // trips_host_on_insert trigger (20261217101500) already created
          // the host/driver row atomically; a duplicate here is success.
          if (/duplicate|unique|conflict/i.test(String(driverParticipantError.message ?? "")) || driverParticipantError.code === "23505" || driverParticipantError.code === "WRITE_CONFLICT") {
            // fall through to lobby
          } else {
        if (stale()) return;
        // Same orphan guard as the split lobby: no driver row, no trip.
        // تحقّق من حذف الرحلة فعليًا قبل رمي الخطأ الأصلي.
        const { data, error } = await db
          .from('trips')
          .delete()
          .eq('id', createdTrip.id)
          .select('id');
        if (error || !data || data.length === 0) {
          console.warn("orphan_trip_cleanup_failed");
        }
        throw driverParticipantError;
          }
      }

      if (stale()) return;
      await consumeIntentAfterTripCreation(intent);

      if (stale()) return;
      haptic('publish');
      toast.success('رحلتك اتنشرت');
      router.push(`/trips/${encodeURIComponent(createdTrip.id)}/lobby`);
    } catch (caughtError) {
      if (stale()) return;
      const caughtMessage = String(
        (caughtError as { message?: unknown } | null)?.message ?? "",
      );
      if (/driver_subscription_required/i.test(caughtMessage)) {
        // DB backstop fired (e.g. subscription expired between load and
        // submit): flip to the gate state and name the real cause
        // instead of the old generic retry message.
        setOfferSub(null);
        setOfferGateState('inactive');
        setOfferError(
          'اشتراكك الشهري مش شغال أو خلص. فعّله بـ ٢٠٠ جنيه من صفحة الاشتراك وبعدين اعرض رحلتك.',
        );
      } else if (/driver_price_required/i.test(caughtMessage)) {
        setOfferError('اكتب سعر كرسي أكبر من صفر بالجنيه — ده اللي كل راكب هيدفعه كاش.');
      } else if (/seats_exceed_vehicle_capacity/i.test(caughtMessage)) {
        setOfferError(
          'عدد الكراسي أكبر من سعة عربيتك الحالية — حدّث الصفحة واختار عدد كراسي على قد العربية.',
        );
      } else if (/verified_driver_required/i.test(caughtMessage)) {
        setOfferError(
          'حسابك كسائق لسه مش موثّق — أول ما يتوثّق هتقدر تعرض رحلات.',
        );
      } else if (/verified_vehicle_required/i.test(caughtMessage)) {
        setOfferError(
          'عربيتك لسه مش موثّقة — أول ما تتوثّق هتقدر تعرض رحلات بيها.',
        );
      } else if (/already have an active trip/i.test(caughtMessage)) {
        setOfferError('عندك رحلة فعالة بالفعل — خلّصها أو سيبها الأول وبعدين اعرض واحدة جديدة.');
      } else if (/trip_creation_rate_limited/i.test(caughtMessage)) {
        setOfferError('عملت رحلات كتير في وقت قصير (الحد ١٠ رحلات في الساعة) — استنى شوية وبعدين جرّب تاني.');
      } else {
        // Session-expiry oracle (PR #55/#56 pattern): the offer button
        // renders from mount-time role/profile state and useUserRole only
        // re-checks on window focus, so a session expiring while the tab
        // stays focused and idle leaves the button visible and the trips
        // insert fails RLS — the stale verified snapshot then skips the
        // verification branch and the generic lies. Re-read the profile
        // row first (a successful round-trip proves the network works);
        // only then split on the live session id. The live-session read
        // runs only after a successful oracle round-trip that returned no
        // row — never a bare session check on a network error (PR #52).
        let outcome: DriverOfferFailureOutcome = 'generic';
        const db = getDb();
        if (db) {
          try {
            const { data: oracle, error: oracleError } = await db
              .from('user_profiles')
              .select('user_id,student_status,driver_status')
              .eq('user_id', intent.user_id)
              .maybeSingle();
            const oracleReadFailed = !!oracleError;
            const oracleRowExists = !!oracle;
            const oracleRow = oracle as {
              user_id?: string;
              student_status?: string | null;
              driver_status?: string | null;
            } | null;
            const liveSessionUserId =
              oracleReadFailed || oracleRowExists
                ? null
                : await getLiveSessionUserId();
            outcome = classifyDriverOfferFailure({
              oracleReadFailed,
              oracleRowExists,
              oracleStudentVerified: oracleRowExists
                ? oracleRow?.student_status === 'verified'
                : null,
              oracleDriverVerified: oracleRowExists
                ? oracleRow?.driver_status === 'verified'
                : null,
              liveSessionUserId,
              mountUserId: intent.user_id,
              profileNotVerified: Boolean(
                profile &&
                  (profile.student_status !== "verified" ||
                    profile.driver_status !== "verified"),
              ),
            });
          } catch {
            outcome = 'generic';
          }
        }
        if (outcome === 'session') {
          setOfferError(
            'انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.',
          );
        } else if (outcome === 'verification') {
          setVerificationBlock(true);
        } else {
          setOfferError('معرفناش نعرض الرحلة دلوقتي. حاول تاني بعد ثواني.');
        }
      }
    } finally {
      releaseActionLock(lockToken);
      if (!stale()) setOffering(false);
    }
  }

  const showDriverOffer =
    Boolean(intent) &&
    intent?.preferred_mode === 'driver_carpool' &&
    role === 'driver_verified';

  const selectedOfferVehicle = offerVehicle;
  const offerSubActive = subscriptionIsActive(offerSub);
  const offerProofPending = offerGateState === 'proof_pending';
  const offerGateWaiting =
    offerProofPending ||
    offerGateState === 'cancel_requested' ||
    offerGateState === 'future_proof_pending';

  // Shown above the subscription gate too (Gemini 3.1 Pro spec,
  // 2026-12-15): the verified car proves the driver is ready — the
  // subscription is the final unlock, not an administrative wall.
  const offerCarCard = offerVehicle ? (
    <p className="rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-4 py-3.5 text-[15px] font-bold">
      {selectedOfferVehicle?.make} {selectedOfferVehicle?.model}
      <span className="mt-0.5 block text-[13px] font-bold text-[var(--fs-text-muted)]">
        العربية اللي هتنشر بيها • {selectedOfferVehicle?.plate_number} • موثّقة
      </span>
    </p>
  ) : null;

  const driverOffer = showDriverOffer ? (
    <section aria-labelledby="matches-driver-offer-heading" className="rounded-2xl border border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)] bg-[color-mix(in_srgb,var(--fs-brand)_12%,transparent)] p-4 text-start shadow-sm">
      <span className="fs-eyebrow">رحلة سائق موثّق</span>
      <h2 id="matches-driver-offer-heading" className="mt-3 text-[22px] font-bold leading-snug">اعرض رحلتك كسائق</h2>
      {/* Intro pitch only in the unlocked form state — in the gated
          state the gate body carries the same value line, so showing
          both would repeat it twice in one card (Gemini spec). */}
      {offerSubActive && offerVehicle && offerStudentStatus === 'verified' && !offerLoading ? (
        <p className="mt-2 text-sm font-semibold leading-7 text-[var(--fs-text-muted)]">
          اعرض الكراسي الفاضية في عربيتك على خطك. سعر الكرسي اللي هتكتبه هو
          اللي كل راكب هيدفعه كاش لما توصّله — وكله ليك، من غير نسبة.
        </p>
      ) : null}

      {offerLoading ? (
        <div
          className="mt-4 space-y-3"
          aria-live="polite"
          aria-label="بنجهّز عربيتك واشتراكك"
        >
          <p className="font-bold text-[var(--fs-text-muted)]">بنجهّز عربيتك واشتراكك…</p>
          <div className="fs-skeleton h-[68px] w-full" />
          <div className="fs-skeleton h-[52px] w-full" />
        </div>
      ) : offerVehicleError || offerSubError ? (
        <div
          role="alert"
          className="mt-4 rounded-2xl border border-[var(--fs-danger-border)] bg-[var(--fs-danger-bg)] p-4 text-sm leading-7 text-[var(--fs-danger-text)]"
        >
          <p>معرفناش نحمّل بيانات عربيتك واشتراكك دلوقتي.</p>
          <button
            type="button"
            onClick={() => {
              setOfferError(null);
              setOfferVehicleReload((reload) => reload + 1);
            }}
            className="tap mt-3 inline-flex min-h-[44px] items-center rounded-2xl bg-[var(--fs-brand)] px-5 py-2.5 text-sm font-bold text-[var(--fs-on-brand)]"
          >
            حاول تاني
          </button>
        </div>
      ) : offerStudentStatus !== 'unknown' &&
        offerStudentStatus !== 'verified' ? (
        <div className="mt-4 rounded-2xl border border-[var(--fs-warning-border)] bg-[var(--fs-warning-bg)] p-4 text-sm leading-7 text-[var(--fs-warning-text)]">
          <p className="font-bold">لازم توثّق حسابك كطالب الأول</p>
          <p className="mt-1">
            تفعيل اشتراك السواق ونشر المشاوير متاحين لطلبة جامعة
            هليوبوليس الموثّقين بس. كمّل توثيق حسابك كطالب الأول.
          </p>
          {offerSubActive ? (
            <p className="mt-1 font-bold">
              اشتراكك شغال، بس مش هتقدر تنزل مشاوير غير لما توثّق
              حسابك كطالب.
            </p>
          ) : offerGateWaiting ? (
            <p className="mt-1 font-bold">
              {offerProofPending
                ? 'إثبات دفع الاشتراك بيتراجع'
                : offerGateState === 'cancel_requested'
                  ? 'طلب إلغاء اشتراكك قيد المراجعة'
                  : 'إثبات تجديد الشهر الجاي بيتراجع'}
            </p>
          ) : null}
          <Link
            href="/profile"
            className="tap mt-3 inline-flex min-h-[44px] items-center rounded-2xl bg-[var(--fs-brand)] px-5 py-2.5 text-sm font-bold text-[var(--fs-on-brand)]"
          >
            توثيق حساب الطالب
          </Link>
        </div>
      ) : !offerVehicle ? (
        <div className="mt-4 rounded-2xl border border-[var(--fs-warning-border)] bg-[var(--fs-warning-bg)] p-4 text-sm leading-7 text-[var(--fs-warning-text)]">
          {offerCarStatus === null ? (
            <>
              <p className="font-bold">لسه مفيش عربية على حسابك</p>
              <p className="mt-1">
                سجّل عربيتك وارفع رخصتها، وبعد ما الإدارة توثّقها
                هتقدر تنشر رحلاتك من هنا.
              </p>
            </>
          ) : (
            <p>
              {offerCarStatus === 'rejected'
                ? 'العربية مرفوضة دلوقتي وده بيمنع نشر رحلات السواق. راجع سبب الرفض وعدّل البيانات من صفحة عربيتي.'
                : offerCarStatus === 'inactive'
                  ? 'العربية غير نشطة حالياً ومش متاحة لنشر الرحلات. فعّلها أو راجع حالتها من صفحة عربيتي.'
                  : 'العربية قيد المراجعة دلوقتي، وهتقدر تنشر الرحلة أول ما تتوثق.'}
            </p>
          )}
          {offerSubActive ? (
            <p className="mt-1 font-bold">
              اشتراكك شغال وبيعدّ، بس مش هتقدر تنزل مشاوير غير لما
              عربيتك تتوثّق.
            </p>
          ) : offerGateWaiting ? (
            <p className="mt-1 font-bold">
              {offerProofPending
                ? 'إثبات دفع الاشتراك بيتراجع'
                : offerGateState === 'cancel_requested'
                  ? 'طلب إلغاء اشتراكك قيد المراجعة'
                  : 'إثبات تجديد الشهر الجاي بيتراجع'}
            </p>
          ) : null}
          {offerCarStatus !== 'pending' ? (
            <Link
              href="/driver/vehicles"
              className="tap mt-3 inline-flex min-h-[44px] items-center rounded-2xl bg-[var(--fs-brand)] px-5 py-2.5 text-sm font-bold text-[var(--fs-on-brand)]"
            >
              {offerCarStatus === null
                ? 'سجّل عربيتك'
                : offerCarStatus === 'rejected'
                  ? 'راجع سبب الرفض من صفحة عربيتي'
                  : 'فعّلها من صفحة عربيتي'}
            </Link>
          ) : null}
        </div>
      ) : !offerSubActive ? (
        <div className="mt-4 space-y-3">
          {offerCarCard}
          {offerError && (
            <p
              role="alert"
              className="rounded-xl bg-[var(--fs-danger-bg)] px-4 py-3 text-sm font-semibold text-[var(--fs-danger-text)]"
            >
              {offerError}
            </p>
          )}
          {/* Subscription gate replaces the form entirely (Gemini spec):
              a disabled/blurred form would push the match results
              below the fold. Elevated surface token, not orange-on-
              orange, so it stays crisp in dark + light. */}
          <div
            aria-live="polite"
            className="rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3.5 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  offerGateWaiting
                    ? 'bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]'
                    : 'bg-[color-mix(in_srgb,var(--fs-brand)_15%,transparent)] text-[var(--fs-brand-text)]'
                }`}
              >
                {offerGateWaiting ? (
                  <Clock3 aria-hidden="true" className="h-5 w-5" />
                ) : offerGateState === 'future_active' ? (
                  <ShieldCheck aria-hidden="true" className="h-5 w-5" />
                ) : (
                  <Wallet aria-hidden="true" className="h-5 w-5" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold">
                  {offerProofPending
                    ? 'إثبات دفع الاشتراك بيتراجع'
                    : offerGateState === 'cancel_requested'
                      ? 'طلب إلغاء اشتراكك قيد المراجعة'
                      : offerGateState === 'future_proof_pending'
                        ? 'إثبات تجديد الشهر الجاي بيتراجع'
                        : offerGateState === 'future_active'
                          ? 'اشتراك الشهر الجاي مدفوع ومتأكد'
                          : 'فعّل اشتراكك عشان تعرض رحلتك'}
                </p>
                {offerSub?.status === 'rejected' ? (
                  <p className="mt-1 text-xs font-bold leading-relaxed text-[var(--fs-danger)]">
                    طلب الاشتراك اللي فات اترفض — تقدر تبعت إثبات دفع جديد.
                  </p>
                ) : null}
                <p className="mt-1 text-xs font-semibold leading-relaxed text-[var(--fs-text-muted)]">
                  {offerProofPending
                    ? 'أول ما الإدارة تأكد الدفع هتقدر تعرض رحلتك من هنا على طول وتاخد الأجرة كاش كاملة.'
                    : offerGateState === 'cancel_requested'
                      ? 'طلب الإلغاء قيد المراجعة، ولو اتقبل هيتحسب الباقي ويترد على إنستاباي. مش هتقدر تعرض رحلات جديدة، والاشتراك من جديد بيفتح بعد ما الاسترداد يخلص.'
                      : offerGateState === 'future_proof_pending'
                        ? 'ده تجديد للشهر الجاي، واشتراك الشهر الحالي لسه مش شغال — فمش هتقدر تعرض رحلتك دلوقتي.'
                        : offerGateState === 'future_active'
                          ? 'هيشتغل لوحده من أول الشهر الجاي. الشهر الحالي لسه مش مدفوع، فمش هتقدر تعرض رحلتك لحد ما يبدأ — أو ادفع الشهر الحالي دلوقتي واشتغل على طول.'
                          : '٢٠٠ جنيه في الشهر بس، ودي الحاجة الوحيدة اللي بنكسب منها. أجرة كل مشوار بتاخدها كاملة كاش من الركاب لما توصّلهم — من غير أي نسبة.'}
                </p>
              </div>
            </div>
            <Link
              href="/driver/subscription"
              className={
                offerGateWaiting
                  ? 'tap mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--fs-border)] bg-transparent px-4 py-2.5 text-sm font-semibold transition'
                  : 'tap mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--fs-brand)] px-4 py-2.5 text-sm font-bold text-[var(--fs-on-brand)] transition'
              }
            >
              {offerGateWaiting
                ? 'شوف حالة الاشتراك'
                : offerGateState === 'future_active'
                  ? 'ادفع اشتراك الشهر الحالي'
                  : 'اشترك بـ ٢٠٠ جنيه في الشهر'}
            </Link>
            <p className="mt-2 text-center text-[11px] font-semibold text-[var(--fs-text-muted)]">
              وتقدر برضه تشوف المشاوير المناسبة لطلبك تحت، وتنضم كراكب لو ظهرت.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {offerCarCard}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[var(--fs-text-muted)]">
                المقاعد الفاضية
              </span>
              {/* Text + inputMode, not type="number": number inputs sanitize
                  Arabic-Indic digits (٣) to empty before onChange sees them.
                  Same pattern as the meetup PIN; range checked in JS above. */}
              <input
                inputMode="numeric"
                dir="ltr"
                disabled={offering}
                value={offerSeats}
                autoComplete="off"
                onChange={(event) => { offerSeatsTouchedRef.current = true; setOfferSeats(normalizeDigits(event.target.value)); }}
                className="fs-field text-center !text-[18px] !font-bold"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[var(--fs-text-muted)]">
                سعر المقعد (ج.م)
              </span>
              <input
                inputMode="decimal"
                dir="ltr"
                disabled={offering}
                value={offerPrice}
                autoComplete="off"
                onChange={(event) => setOfferPrice(normalizeDigits(event.target.value))}
                placeholder="مثال: ٤٠"
                className="fs-field text-center !text-[18px] !font-bold"
              />
            </label>
          </div>

          <div className="fs-fare-preview flex items-center justify-between gap-3" aria-live="polite">
            <span className="text-[13.5px] font-extrabold leading-6">
              لو الكراسي اتملت، هتاخد
              <span className="block text-[12px] font-bold text-[var(--fs-text-muted)]">كاش كله ليك — من غير نسبة</span>
            </span>
            <span className="shrink-0 text-[24px] font-bold leading-none text-[var(--fs-accent-text)]">
              {(() => {
                // Same acceptance as submit (seats 1..car cap, price
                // >0 and <=5000): cleared/over-cap seats or an
                // out-of-range price must not preview a total the
                // publish button then rejects.
                const total = previewFareTotal(
                  offerSeats,
                  offerPrice,
                  offerVehicle?.max_passenger_seats,
                );
                return total !== null
                  ? `${formatArabicNumber(total)} ج`
                  : '— ج';
              })()}
            </span>
          </div>

          {offerError && (
            <p
              role="alert"
              className="rounded-xl bg-[var(--fs-danger-bg)] px-4 py-3 text-sm font-semibold text-[var(--fs-danger-text)]"
            >
              {offerError}
            </p>
          )}

          <button
            type="button"
            onClick={() => void startDriverOffer()}
            disabled={anyActionBusy}
            aria-busy={offering || undefined}
            className="tap w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-4 text-[16px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition hover:bg-[var(--fs-brand-hover)] disabled:opacity-60"
          >
            {offering ? 'بننشر رحلتك في البحث…' : 'انشر الرحلة وادخل اللوبي'}
          </button>
        </div>
      )}
    </section>
  ) : null;

  const selectedMatch =
    matches.find((match) => match.trip_id === selectedTripId) ?? null;
  // Driver photo for the trust card (#952): the enrichment RPC returns
  // the avatar key; resolve a short-lived URL only for the open sheet.
  const [driverAvatar, setDriverAvatar] = useState<{
    key: string;
    url: string;
  } | null>(null);
  const selectedDriverAvatarKey = selectedMatch?.driver_avatar_key ?? null;
  const driverAvatarUrl =
    driverAvatar && driverAvatar.key === selectedDriverAvatarKey
      ? driverAvatar.url
      : null;
  useEffect(() => {
    if (!selectedDriverAvatarKey) return;
    let cancelled = false;
    // Signed URLs expire after 300s (upload.ts): re-sign on the
    // refresh cadence while the sheet stays open, keeping the
    // current URL when a refresh fails (next tick retries).
    const sign = () => {
      void getAvatarUrl(selectedDriverAvatarKey).then((url) => {
        if (!cancelled && url) {
          setDriverAvatar({ key: selectedDriverAvatarKey, url });
        }
      });
    };
    sign();
    const timer = window.setInterval(sign, AVATAR_URL_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedDriverAvatarKey]);
  const genderBadgeLabel = (match: MatchRow) =>
    match.gender_policy === 'female_only'
      ? 'بنات بس'
      : match.gender_policy === 'male_only'
        ? 'ولاد بس'
        : null;

  // Same modal-sheet a11y as the other five dialogs (initial focus,
  // focus trap, inert background, focus return, Escape): this sheet
  // previously had only a manual Escape listener.
  const sheetDialogRef = useDialogA11y<HTMLElement>(
    selectedMatch !== null,
    () => setSelectedTripId(null),
  );

  const switchButtons = switchOffer ? (
    <div className="mt-3 flex gap-2">
      <button
        type="button"
        disabled={anyActionBusy}
        onClick={() =>
          void reserveSeat(switchOffer.match, switchOffer.fromTripId)
        }
        className="tap flex-1 rounded-2xl bg-[var(--fs-brand)] px-4 py-3 text-[15px] font-black text-[var(--fs-on-brand)] transition active:scale-[0.98] disabled:opacity-60"
      >
        {reservingId === switchOffer.match.trip_id
          ? 'بنبدّل…'
          : 'بدّل للمشوار ده'}
      </button>
      <Link
        href={`/trips/${switchOffer.fromTripId}/lobby`}
        className="tap flex flex-1 items-center justify-center rounded-2xl border border-[var(--fs-border)] px-4 py-3 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.98]"
      >
        ارجع لمشواري الحالي
      </Link>
    </div>
  ) : null;

  return (
    <main
      dir="rtl"
      lang="ar"
      className="flex min-h-full flex-col px-4 pb-24 pt-4 md:pb-10"
    >
      <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col">
        <PullRefreshIndicator
          pull={ptr.pull}
          refreshing={ptr.refreshing}
          manualFailed={ptr.manualFailed}
          hasSuccess={ptr.lastSuccessAt !== null}
        />
        {/* Sonar header (Gemini strong round 5): origin eyebrow + title +
            general subtitle (never one forced destination), refresh only —
            the single create CTA lives under the radar. */}
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--fs-success-text)]">
              {/* Live ping only while a request is actually searching —
                  expired/ended/missing/session states are not live. */}
              <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                {!sessionExpired && !requestExpired && !requestEnded && !showNoRequestState ? (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--fs-success)] opacity-70 motion-reduce:animate-none" />
                ) : null}
                <span className={`relative inline-flex h-2 w-2 rounded-full ${!sessionExpired && !requestExpired && !requestEnded && !showNoRequestState ? 'bg-[var(--fs-success)]' : 'bg-[var(--fs-text-subtle)]'}`} />
              </span>
              طالع من جامعة هليوبوليس
            </p>
            <h1 className="mt-1 text-[22px] font-bold leading-[1.25]">بحث الرحلات</h1>
            <p className="mt-0.5 text-[13px] text-[var(--fs-text-muted)]">
              {sessionExpired
                ? 'انتهت جلستك — سجّل دخول من الأول وجرّب تاني'
                : requestExpired
                  ? 'وقت الطلب خلص'
                  : requestEnded
                    ? 'طلب المشوار ده مبقاش شغال'
                    : showNoRequestState
                      ? 'ابدأ بطلب مشوارك عشان نشوف لك أقرب النتائج'
                      : 'المشاوير المناسبة لطلبك وميعادك، طالعة من الجامعة — ترتيبها بيحسب قرب الوجهة والميعاد وتقييم المنظّم ولو من نفس كليتك'}
            </p>
            {previewMode ? (
              <p className="mt-1 text-[12px] font-bold text-[var(--fs-amber-text)]">
                دي مشاوير تجريبية للمعاينة، مش مشاوير حقيقية على حسابك.
              </p>
            ) : null}
          </div>
        </div>

        {verificationBlock && !showNoRequestState && (
          <div
            role="alert"
            className="mb-5 rounded-2xl border border-[var(--fs-info-border)] bg-[var(--fs-info-bg)] p-4 text-sm leading-6 text-[var(--fs-info-text)]"
          >
            <p className="font-extrabold">حسابك لسه مش موثّق أو موقوف مؤقتًا</p>
            <p className="mt-1">
              مش هتقدر تنضم أو تبدأ رحلة غير بعد ما التوثيق يخلص، ولو الحساب موقوف
              مؤقتًا جرّب تاني بعد ما فترة الإيقاف تخلص. تابع حالة المراجعة من
              ملفك الشخصي.
            </p>
            <Link
              href="/profile"
              className="mt-2 inline-block font-bold text-[var(--fs-info-text)] underline underline-offset-4"
            >
              افتح ملفك الشخصي
            </Link>
          </div>
        )}

        {error && !showNoRequestState && (
          <div
            role="alert"
            className="mb-5 rounded-2xl border border-[var(--fs-danger-border)] bg-[var(--fs-danger-bg)] p-4 text-sm font-semibold leading-6 text-[var(--fs-danger-text)]"
          >
            {error}
            {switchButtons}
          </div>
        )}

        {sessionExpired ? (
          <section aria-labelledby="matches-relogin-heading" className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[color-mix(in_srgb,var(--fs-brand)_12%,transparent)] text-[var(--fs-brand-text)]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 id="matches-relogin-heading" className="mt-6 text-2xl font-bold">
              سجّل دخول من الأول
            </h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[var(--fs-text-muted)]">
              انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.
            </p>
            <Link
              href={`/auth?mode=signin&redirect=${encodeURIComponent(`/matches?intent=${intentId}`)}`}
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[var(--fs-brand)] px-5 text-[15px] font-bold text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[color-mix(in_srgb,var(--fs-brand)_25%,transparent)]"
            >
              تسجيل الدخول
            </Link>
            <div className="mt-5">
              <Link
                href="/home"
                className="inline-flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-bold text-[var(--fs-text-muted)] transition hover:text-[var(--fs-text)] focus:outline-none focus:ring-4 focus:ring-[var(--fs-border-strong)]"
              >
                ارجع للرئيسية
              </Link>
            </div>
          </section>
        ) : showNoRequestState ? (
          <section aria-labelledby="matches-no-active-request-heading" className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[color-mix(in_srgb,var(--fs-brand)_12%,transparent)] text-[var(--fs-brand-text)]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 id="matches-no-active-request-heading" className="mt-6 text-2xl font-bold">
              لسه مفيش طلب مشوار شغّال
            </h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[var(--fs-text-muted)]">
              ابدأ طلب جديد وحدّد وجهتك ومعادك، وبعدها هنقدر ندوّر لك على
              أقرب المشاوير على خطك.
            </p>
            <Link
              href="/commute/new"
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[var(--fs-brand)] px-5 text-[15px] font-bold text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[color-mix(in_srgb,var(--fs-brand)_25%,transparent)]"
            >
              ابدأ مشوار جديد
            </Link>
            <div className="mt-5">
              <Link
                href="/home"
                className="inline-flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-bold text-[var(--fs-text-muted)] transition hover:text-[var(--fs-text)] focus:outline-none focus:ring-4 focus:ring-[var(--fs-border-strong)]"
              >
                ارجع للرئيسية
              </Link>
            </div>
          </section>
        ) : requestExpired ? (
          <section aria-labelledby="matches-request-expired-heading" className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[color-mix(in_srgb,var(--fs-brand)_12%,transparent)] text-[var(--fs-brand-text)]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 id="matches-request-expired-heading" className="mt-6 text-2xl font-bold">وقت الطلب خلص</h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[var(--fs-text-muted)]">
              وقت طلب المشوار ده خلص، فمبقاش ينفع تنضم أو تبدأ لوبي أو
              تعرض رحلة كسائق منه. اعمل طلب جديد بمعاد جديد.
            </p>
            <Link
              href="/commute/new"
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[var(--fs-brand)] px-5 text-[15px] font-bold text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[color-mix(in_srgb,var(--fs-brand)_25%,transparent)]"
            >
              ابدأ مشوار جديد
            </Link>
            <div className="mt-5">
              <Link
                href="/home"
                className="inline-flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-bold text-[var(--fs-text-muted)] transition hover:text-[var(--fs-text)] focus:outline-none focus:ring-4 focus:ring-[var(--fs-border-strong)]"
              >
                ارجع للرئيسية
              </Link>
            </div>
          </section>
        ) : requestEnded ? (
          <section aria-labelledby="matches-request-inactive-heading" className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[color-mix(in_srgb,var(--fs-brand)_12%,transparent)] text-[var(--fs-brand-text)]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 id="matches-request-inactive-heading" className="mt-6 text-2xl font-bold">
              طلب المشوار ده مبقاش شغال
            </h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[var(--fs-text-muted)]">
              لو انضميت أو بدأت رحلة هتلاقيها في «رحلاتي»، ولو لأ اعمل
              طلب مشوار جديد.
            </p>
            <Link
              href="/trips/mine"
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[var(--fs-brand)] px-5 text-[15px] font-bold text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[color-mix(in_srgb,var(--fs-brand)_25%,transparent)]"
            >
              رحلاتي
            </Link>
            <div className="mt-5">
              <Link
                href="/commute/new"
                className="inline-flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-bold text-[var(--fs-text-muted)] transition hover:text-[var(--fs-text)] focus:outline-none focus:ring-4 focus:ring-[var(--fs-border-strong)]"
              >
                ابدأ مشوار جديد
              </Link>
            </div>
          </section>
        ) : loading ? (
          <div role="status" aria-busy="true" aria-label="بندوّر على مشاوير على خطك">
            <div className="fs-skeleton min-h-[420px] w-full !rounded-[24px]" />
            <p className="pt-3 text-center text-sm font-extrabold text-[var(--fs-text-muted)]">
              بندوّر على مشاوير على خطك…
            </p>
          </div>
        ) : intent ? (
          <div className="flex flex-1 flex-col gap-4">
            {driverOffer}

            {/* Sonar stage (Taha 2026-12-10): trips float as bubbles
                around the university beacon; tap = info sheet, never a
                direct join. Bubbles come only from find_matching_trips
                (or the existing preview seed when there is no backend). */}
            <section
              aria-label="بحث الرحلات المتاحة"
              className="relative min-h-[450px] flex-1 overflow-hidden rounded-[24px] border border-[var(--fs-border)] bg-[var(--fs-surface)] shadow-[var(--fs-card-shadow)]"
            >
              <span aria-hidden="true" className="absolute left-1/2 top-1/2 aspect-square w-[min(340px,94%)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color-mix(in_srgb,var(--fs-brand)_11%,transparent)]" />
              <span aria-hidden="true" className="absolute left-1/2 top-1/2 aspect-square w-[min(248px,70%)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color-mix(in_srgb,var(--fs-brand)_16%,transparent)]" />
              <span aria-hidden="true" className="absolute left-1/2 top-1/2 aspect-square w-[min(156px,44%)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color-mix(in_srgb,var(--fs-brand)_22%,transparent)]" />
              <span aria-hidden="true" className="fs-radar-ping" />
              <span aria-hidden="true" className="fs-radar-ping" style={{ animationDelay: '1.65s' }} />
              <span aria-hidden="true" className="fs-radar-sweep" />

              <div
                aria-hidden="true"
                className="absolute left-1/2 top-1/2 z-[2] flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1"
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--fs-brand)] text-[var(--fs-on-brand)] shadow-[var(--fs-brand-shadow)]">
                  <GraduationCap className="h-8 w-8" strokeWidth={2} />
                </span>
                <span className="rounded-full bg-[var(--fs-surface-alt)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--fs-text)]">
                  الجامعة
                </span>
              </div>

              {matches.map((match, matchIndex) => {
                const isDriver = match.trip_mode === 'driver_carpool';
                const seats = Number(match.seats_available);
                const badge = genderBadgeLabel(match);
                // Golden-angle scatter (same as /home sonar) so bubbles
                // spread around the beacon and never stack on one ring.
                const angle = ((matchIndex * 137.5 + 24) * Math.PI) / 180;
                const radius = matchIndex % 2 === 0 ? 0.8 : 0.56;
                const inner =
                  matches.length <= 2
                    ? [
                        { left: 68, top: 28 },
                        { left: 32, top: 72 },
                      ][matchIndex]
                    : null;
                const left =
                  inner?.left ??
                  Math.min(68, Math.max(32, 50 + Math.cos(angle) * radius * 50));
                const top =
                  inner?.top ??
                  Math.min(82, Math.max(18, 50 + Math.sin(angle) * radius * 50));
                return (
                  <button
                    key={match.trip_id}
                    type="button"
                    onClick={() => setSelectedTripId(match.trip_id)}
                    className={`fs-radar-bubble tap ${isDriver ? 'fs-radar-bubble-driver' : 'fs-radar-bubble-student'}`}
                    style={{
                      left: `${left}%`,
                      top: `${top}%`,
                      animationDelay: `${matchIndex * 140}ms`,
                    }}
                    aria-label={`${isDriver ? 'رحلة سائق' : 'جروب طلبة بيقسّم الأجرة'} — ${match.destination_label}${badge ? ` — ${badge}` : ''} — بداية نافذة التحرك ${formatDeparture(match.departure_window_start)}${isDriver && match.price_per_seat_egp != null ? ` — ${formatArabicNumber(Number(match.price_per_seat_egp))} ج للكرسي كاش` : ''} — ${seats > 0 ? `فاضل ${formatSeatCount(seats)}` : 'المشوار اتملى'} — دوس لعرض التفاصيل`}
                  >
                    <span className="flex items-center gap-1.5 text-start">
                      <span
                        className={`fs-radar-icon-box !h-7 !w-7 ${isDriver ? 'fs-radar-icon-box-driver' : 'fs-radar-icon-box-student'}`}
                        aria-hidden="true"
                      >
                        {isDriver ? (
                          <Car className="h-4 w-4" strokeWidth={2.4} />
                        ) : (
                          <Users className="h-4 w-4" strokeWidth={2.4} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-black leading-4 text-[var(--fs-text)]">
                          {match.destination_label.replace(/\s+-\s+/g, ' — ')}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] font-bold leading-3.5 text-[var(--fs-text-muted)] tabular-nums">
                          {isDriver && match.price_per_seat_egp != null ? (
                            <>
                              <span className="font-black text-[var(--fs-brand-text)]">
                                {formatArabicNumber(Number(match.price_per_seat_egp))} ج للكرسي كاش
                              </span>
                              {' • '}
                            </>
                          ) : null}
                          {isDriver
                            ? seats > 0
                              ? `فاضل ${formatSeatCount(seats)}`
                              : 'اتملى'
                            : `تقسيم مشوار • ${seats > 0 ? `فاضل ${formatSeatCount(seats)}` : 'اتملى'}`}
                        </span>
                      </span>
                      <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-[var(--fs-text-subtle)]" strokeWidth={2.4} aria-hidden="true" />
                    </span>
                    {badge ? (
                      <span className="mt-1.5 inline-block rounded-full bg-[var(--fs-amber-bg)] px-2 py-px text-[9.5px] font-black text-[var(--fs-amber-text)]">
                        {badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </section>

            {matches.length > 0 && !previewMode ? (
              <p className="text-center text-[12.5px] font-semibold leading-6 text-[var(--fs-text-muted)]">
                {matches.length >= 20
                  ? 'بنعرض أنسب ٢٠ مشوار لقيناهم لطلبك — ممكن يكون في مشاوير تانية مناسبة ما ظهرتش. '
                  : matches.length === 1
                    ? 'لقينا مشوار واحد مناسب لطلبك. '
                    : matches.length === 2
                      ? 'لقينا مشوارين مناسبين لطلبك. '
                      : `لقينا ${formatArabicNumber(matches.length)} مشاوير مناسبة لطلبك. `}
                مكان كل مشوار في البحث مش مقياس لبُعده — دوس على أي
                واحد شوف التفاصيل.
              </p>
            ) : null}

            {matches.length === 0 ? (
              <section aria-labelledby="matches-no-match-heading" className="fs-premium-card px-5 py-6 text-center">
                <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--fs-teal-soft)]">
                  <span aria-hidden="true" className="absolute h-12 w-12 animate-ping rounded-full border border-[color-mix(in_srgb,var(--fs-teal)_40%,transparent)] motion-reduce:animate-none" />
                  <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[var(--fs-teal)] text-[var(--fs-on-success)] shadow-lg">
                    <Radar className="h-5 w-5" aria-hidden="true" />
                  </span>
                </div>
                <h2 id="matches-no-match-heading" className="mt-4 text-[16px] font-bold">لسه مفيش مشوار مناسب</h2>
                <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-6 text-[var(--fs-text-muted)]">
                  البحث بيحدّث نفسه كل ٢٠ ثانية طول ما الصفحة مفتوحة
                  قدامك. المشوار بيظهر هنا لما وجهته أو خط سيره يكون قريب
                  من وجهتك، ونافذة تحركه تتقاطع مع وقت طلبك ولسه ما خلصتش،
                  وفيه مقاعد على قد طلبك، ونوعه واختيار مين يركب مناسبين
                  لطلبك، ومفيش حظر بينك وبين حد من أعضائه — ورحلات السائق
                  بتظهر بس طول ما السائق وعربيته موثّقين. ولو مستعجل، ابدأ
                  إنت رحلة جديدة من تحت.
                </p>
              </section>
            ) : null}

            {/* One create CTA only (#985): a single secondary floating
                dock pinned to the bottom of the sonar column — no
                header/inline/dashed duplicates. The create flow itself
                carries the mode choice (driver vs split). */}
            <div className="sticky bottom-3 z-30 mt-auto">
            <Link
              href="/commute/new"
              className="tap flex h-[54px] w-full items-center gap-3 rounded-2xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-2)] px-4 text-[15px] font-bold text-[var(--fs-text)] shadow-[var(--fs-shadow-elevated)] transition hover:border-[color-mix(in_srgb,var(--fs-brand)_50%,transparent)] active:scale-[0.985]"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--fs-brand)_15%,transparent)] text-[var(--fs-brand-text)]" aria-hidden="true">
                <Plus className="h-5 w-5" strokeWidth={2.4} />
              </span>
              <span className="min-w-0 text-start leading-tight">
                ابدأ رحلة جديدة من الجامعة
                <span className="block text-[12px] font-semibold text-[var(--fs-text-muted)]">
                  كرحلة سائق بعربيتك أو جروب تقسيم مع طلبة
                </span>
              </span>
            </Link>
            </div>

          </div>
        ) : error ? (
          // The intent SELECT itself failed (network/500): intent is still
          // null, so without this arm the chain rendered nothing under the
          // error banner. Offer the same retry the header button does.
          <section aria-labelledby="matches-unavailable-heading" className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <h2 id="matches-unavailable-heading" className="text-2xl font-bold">
              مش قادرين نوصل لنتائج المطابقة دلوقتي
            </h2>
            <button
              type="button"
              onClick={() => void ptr.refresh()}
              disabled={loading || ptr.refreshing}
              aria-busy={loading || ptr.refreshing || undefined}
              className="tap mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[var(--fs-brand)] px-5 text-[15px] font-bold text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99] disabled:opacity-50"
            >
              {ptr.refreshing ? 'بنحدّث…' : 'تحديث'}
            </button>
          </section>
        ) : null}
      </div>
      <AnimatePresence>
        {selectedMatch ? (
          <div className="fixed inset-0 z-50" role="presentation" data-dialog-root>
            <motion.button
              type="button"
              tabIndex={-1}
              aria-label="اقفل تفاصيل الرحلة"
              onClick={() => setSelectedTripId(null)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.18 }}
              className="absolute inset-0 h-full w-full cursor-default bg-[var(--fs-scrim)]"
            />
            <motion.section
              ref={sheetDialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="sonar-sheet-title"
              initial={reduceMotion ? { opacity: 0 } : { y: '100%' }}
              animate={reduceMotion ? { opacity: 1 } : { y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { y: '100%' }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 320, damping: 32 }
              }
              className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[560px] rounded-t-[24px] border border-b-0 border-[var(--fs-border)] bg-[var(--fs-surface)] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 shadow-[var(--fs-shadow-elevated)]"
            >
              {(() => {
                const match = selectedMatch;
                const isDriver = match.trip_mode === 'driver_carpool';
                const seats = Number(match.seats_available);
                const seatsNeeded = Number(intent?.seats_needed ?? 1);
                const notEnoughSeats =
                  Number.isFinite(seatsNeeded) && seatsNeeded > seats;
                const badge = genderBadgeLabel(match);
                // Driver trips: total_seats is passenger seats only, so
                // people slots = driver + passengers (1..6 offered);
                // splits are 4 students. Hardcoding 4 drew phantom
                // empty seats / hid real riders (see seat-slots.ts).
                const { slotCount, occupied } = sonarSeatSlots(
                  isDriver,
                  match.total_seats,
                  seats,
                );
                return (
                  <>
                    <div aria-hidden="true" className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[var(--fs-border)]" />
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-bold ${
                            isDriver
                              ? 'bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]'
                              : 'bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]'
                          }`}
                        >
                          {isDriver ? (
                            <>
                              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                              رحلة سائق
                            </>
                          ) : (
                            <>
                              <Users className="h-4 w-4" aria-hidden="true" />
                              جروب طلبة — تقسيم
                            </>
                          )}
                        </span>
                        {badge ? (
                          <span className="inline-flex rounded-lg bg-[var(--fs-amber-bg)] px-2.5 py-1 text-[12px] font-bold text-[var(--fs-amber-text)]">
                            {badge}
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        aria-label="اقفل"
                        onClick={() => setSelectedTripId(null)}
                        className="tap -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-alt)] text-[var(--fs-text)] transition active:scale-[0.97]"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>

                    <h2 id="sonar-sheet-title" className="mt-2 text-[22px] font-bold leading-[1.3]">
                      {match.destination_label}
                    </h2>
                    <p className="mt-1 text-[13.5px] font-semibold leading-6 text-[var(--fs-text-muted)]">
                      من جامعة هليوبوليس • بداية نافذة التحرك{' '}
                      <time
                        dateTime={match.departure_window_start}
                        className="font-bold text-[var(--fs-text)]"
                      >
                        {formatDeparture(match.departure_window_start)}
                      </time>
                      {match.departure_window_end ? (
                        <>
                          {' '}— آخر موعد للانضمام{' '}
                          <time
                            dateTime={match.departure_window_end}
                            className="font-bold text-[var(--fs-text)]"
                          >
                            {formatDeparture(match.departure_window_end)}
                          </time>{' '}
                          <JoinCountdown
                            windowEnd={match.departure_window_end}
                          />
                        </>
                      ) : null}
                    </p>

                    {isDriver ? (
                      <div className="mt-3">
                        <DriverTrustCard
                          name={match.driver_name ?? 'سائق FareShare'}
                          faculty={match.driver_faculty}
                          avatarUrl={driverAvatarUrl}
                          vehicleLabel={match.vehicle_label}
                          vehicleNote="رقم اللوحة بيظهر بعد ما تنضم"
                          ratingAvg={match.driver_rating_avg}
                          ratingCount={match.driver_rating_count}
                          completedTrips={match.driver_completed_trips}
                          studentVerified={match.driver_student_verified}
                          driverVerified={match.driver_verified}
                          vehicleVerified={match.vehicle_verified}
                        />
                      </div>
                    ) : (
                      <p className="mt-3 flex items-center gap-2 rounded-xl bg-[var(--fs-surface-alt)] px-3.5 py-3 text-[13.5px] font-bold leading-6">
                        <Users className="h-5 w-5 shrink-0 text-[var(--fs-accent-text)]" aria-hidden="true" />
                        جروب طلبة بيتقاسموا أجرة المشوار بينهم — اتفقوا على نصيب كل واحد في الشات
                      </p>
                    )}

                    <div className="mt-4 flex items-center justify-between gap-3">
                      <div className={`flex items-center ${slotCount > 5 ? 'gap-1.5' : 'gap-2'}`} aria-label={`فاضل ${formatSeatCount(Math.max(0, seats))}`}>
                        {Array.from({ length: slotCount }, (_, slot) => slot).map((slot) => (
                          <span
                            key={slot}
                            aria-hidden="true"
                            className={`flex ${slotCount > 5 ? 'h-9 w-9' : 'h-10 w-10'} shrink-0 items-center justify-center rounded-full border-2 ${
                              slot < occupied
                                ? isDriver
                                  ? 'border-[var(--fs-brand)] bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]'
                                  : 'border-[var(--fs-teal)] bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]'
                                : 'border-dashed border-[color-mix(in_srgb,var(--fs-teal)_55%,transparent)] text-[var(--fs-accent-text)]'
                            }`}
                          >
                            {slot < occupied ? (
                              match.seat_initials?.[slot] ? (
                                <span className="text-[13px] font-black">{match.seat_initials[slot]}</span>
                              ) : slot === 0 && match.driver_name ? (
                                <span className="text-[13px] font-black">{nameInitial(match.driver_name, "؟")}</span>
                              ) : (
                                <User className="h-4 w-4" strokeWidth={2.6} />
                              )
                            ) : (
                              <span className="text-[13px] font-black">+</span>
                            )}
                          </span>
                        ))}
                      </div>
                      <p className={`text-[14px] font-bold ${seats > 0 ? 'text-[var(--fs-accent-text)]' : 'text-[var(--fs-text-muted)]'}`}>
                        {seats < 1 ? 'المشوار اتملى' : `فاضل ${formatSeatCount(seats)}`}
                        {(isDriver ? match.driver_verified : match.driver_student_verified) ? (
                          <span className="mt-0.5 flex items-center gap-1 text-[11.5px] font-bold text-[var(--fs-accent-text)]">
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            {isDriver ? 'سائق موثّق' : 'طالب موثّق'}
                          </span>
                        ) : null}
                      </p>
                    </div>

                    <p className="mt-3 leading-6">
                      {isDriver && match.price_per_seat_egp != null ? (
                        <>
                          <span className="text-[20px] font-bold tabular-nums">
                            {formatArabicNumber(Number(match.price_per_seat_egp))} ج كاش
                          </span>{' '}
                          <span className="text-[12.5px] font-semibold text-[var(--fs-text-muted)]">
                            للكرسي — كاش للسائق لما توصّل
                            {seatsNeeded > 1
                              ? ` • الإجمالي لـ ${formatSeatCount(seatsNeeded)}: ${formatArabicNumber(Number(match.price_per_seat_egp) * seatsNeeded)} ج`
                              : ''}
                          </span>
                        </>
                      ) : isDriver ? (
                        <span className="text-[15px] font-bold">
                          سعر الكرسي مش ظاهر دلوقتي
                        </span>
                      ) : (
                        <span className="text-[15px] font-bold">
                          مفيش سعر ثابت — الأجرة بتتقسم على الجروب
                        </span>
                      )}
                    </p>

                    {verificationBlock ? (
                      <p role="alert" className="mt-3 rounded-xl border border-[var(--fs-info-border)] bg-[var(--fs-info-bg)] px-4 py-3 text-sm font-semibold leading-6 text-[var(--fs-info-text)]">
                        حسابك لسه مش موثّق أو موقوف مؤقتًا — مش هتقدر تنضم
                        أو تبدأ رحلة غير بعد ما التوثيق يخلص أو فترة الإيقاف تخلص.
                        تابع الحالة من{' '}
                        <Link href="/profile" className="font-bold underline underline-offset-4">
                          ملفك الشخصي
                        </Link>
                        .
                      </p>
                    ) : error ? (
                      <div role="alert" className="mt-3 rounded-xl border border-[var(--fs-danger-border)] bg-[var(--fs-danger-bg)] px-4 py-3 text-sm font-semibold leading-6 text-[var(--fs-danger-text)]">
                        {error}
                        {switchButtons}
                      </div>
                    ) : null}

                    {previewMode ? (
                      <p role="note" className="mt-3 rounded-xl border border-[var(--fs-warning-border)] bg-[var(--fs-warning-bg)] px-4 py-3 text-sm font-semibold leading-6 text-[var(--fs-warning-text)]">
                        دي معاينة تجريبية — الحجز هنا مش حجز حقيقي على حسابك.
                      </p>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void reserveSeat(match)}
                      disabled={anyActionBusy || seats < 1 || notEnoughSeats}
                      aria-busy={reservingId === match.trip_id || undefined}
                      className="tap mt-4 h-[52px] w-full rounded-xl bg-[var(--fs-brand)] px-5 text-[15.5px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {reservingId === match.trip_id
                        ? isDriver
                          ? seatsNeeded > 1
                            ? `بنحجز ${formatSeatCount(seatsNeeded)}…`
                            : 'بنحجز مكانك…'
                          : 'بنضمّك للجروب…'
                        : seats < 1
                          ? 'المشوار اتملى'
                          : notEnoughSeats
                            ? `مش كفاية — متاح ${formatSeatCount(seats)} بس`
                            : isDriver
                              ? seatsNeeded > 1
                                ? `احجز ${formatSeatCount(seatsNeeded)} وادخل اللوبي`
                                : 'احجز مكانك وادخل اللوبي'
                              : seatsNeeded > 1
                                ? `انضم بـ ${formatSeatCount(seatsNeeded)} وادخل اللوبي`
                                : 'انضم للجروب وادخل اللوبي'}
                    </button>
                  </>
                );
              })()}
            </motion.section>
          </div>
        ) : null}
      </AnimatePresence>
    </main>
  );
}

// Keyed by intent id: client-side navigation from one search's
// /matches?intent=A to another's ?intent=B (back/forward between two
// searches, a fresh search link) reuses this component instance, so
// without the key the selected-trip sheet, switch offer, reserving
// flag and driver-offer form (seats/price/error) from intent A carry
// into B while loadMatches already targets B — the sheet can reopen
// on a same-id trip under the wrong intent and the switch offer
// reserves A's match. The key forces a full remount per intent
// (trip-pages pattern, #1470).
function MatchesKeyed() {
  const searchParams = useSearchParams();
  const intentId = searchParams.get('intent') ?? '';
  return <MatchesContent key={intentId} />;
}

export default function MatchesPage() {
  return (
    <Suspense
      fallback={
        <main
          dir="rtl"
          lang="ar"
          className="mx-auto w-full max-w-[560px] px-4 pt-6"
        >
          <div
            role="status"
            aria-busy="true"
            aria-label="بنجهّز نتائجك"
            className="space-y-3.5"
          >
            <div aria-hidden="true" className="space-y-3.5">
              <div className="fs-skeleton h-24 w-full" />
              <div className="fs-skeleton h-44 w-full" />
              <div className="fs-skeleton h-44 w-full" />
            </div>
          </div>
        </main>
      }
    >
      <MatchesKeyed />
    </Suspense>
  );
}

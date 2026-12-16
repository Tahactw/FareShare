'use client';

import { motion } from 'motion/react';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Car, Check, Clock3, Compass, Radar, Users, Wallet } from 'lucide-react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { getDb, getLiveSessionUserId } from '@/lib/backend';
import { useUserRole } from '@/lib/useUserRole';
import { useAuthIdentityInvalidation } from '@/lib/useAuthIdentityInvalidation';
import { normalizeDigits } from '@/lib/normalize-digits';
import {
  coveringSubscription,
  subscriptionIsActive,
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

  const fallback: IntentRecord = {
    id: intentId,
    campus_id: 'preview-campus',
    user_id: 'preview-user',
    status: 'searching',
    preferred_mode: 'rider_split',
    destination_label: 'التجمع الخامس',
    destination_point: 'POINT(31.4289 30.0074)',
    departure_window_start: start.toISOString(),
    departure_window_end: end.toISOString(),
    expires_at: null,
    seats_needed: 1,
    gender_policy: 'any',
    max_wait_minutes: 15,
  };

  try {
    const raw = window.localStorage.getItem('fareshare_preview_intent');
    if (raw) {
      const saved = JSON.parse(raw) as Partial<IntentRecord>;
      return {
        ...fallback,
        ...saved,
        id: intentId,
        destination_label:
          saved.destination_label ?? fallback.destination_label,
      };
    }
  } catch {
    // A damaged preview value should never prevent the screen from rendering.
  }

  return fallback;
}

function createPreviewMatches(intent: IntentRecord): MatchRow[] {
  return [
    {
      trip_id: 'preview-trip-driver',
      score: 94,
      seats_available: 2,
      departure_window_start: intent.departure_window_start,
      price_per_seat_egp: 55,
      destination_label: intent.destination_label,
      trip_mode: 'driver_carpool',
    },
    {
      trip_id: 'preview-trip-split',
      score: 82,
      seats_available: 3,
      departure_window_start: new Date(
        new Date(intent.departure_window_start).getTime() + 10 * 60 * 1000,
      ).toISOString(),
      price_per_seat_egp: 40,
      destination_label: intent.destination_label,
      trip_mode: 'rider_split',
    },
  ];
}

function savePreviewTrip(trip: Record<string, unknown>) {
  window.localStorage.setItem('fareshare_preview_trip', JSON.stringify(trip));
}

function formatDeparture(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'المعاد هيتأكد في اللوبي';
  }

  return new Intl.DateTimeFormat('ar-EG', {
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function matchPercentage(score: number) {
  const numericScore = Number(score);
  if (!Number.isFinite(numericScore)) {
    return 0;
  }

  const percentage = numericScore <= 1 ? numericScore * 100 : numericScore;
  return Math.min(100, Math.max(0, Math.round(percentage)));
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

function randomShareToken() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `share-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function MatchesContent() {
  const router = useRouter();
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
  // Subscription gate (mirrors /commute/new): the offer form only opens
  // with an active monthly subscription — an unsubscribed driver used to
  // fill seats/price and hit the DB guard's generic rejection.
  const [offerSub, setOfferSub] = useState<DriverSubscription | null>(null);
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
  const loadMatches = useCallback(async (silent = false) => {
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
      return;
    }

    const db = getDb();

    if (!db) {
      const previewIntent = readPreviewIntent(intentId);
      setPreviewMode(true);
      setIntent(previewIntent);
      setMatches(createPreviewMatches(previewIntent));
      setLoading(false);
      return;
    }

    setPreviewMode(false);

    try {
      const { data: intentData, error: intentError } = await db
        .from('commute_intents')
        .select('*')
        .eq('id', intentId)
        .maybeSingle();

      if (stale()) return;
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
        if (stale()) return;
        if (liveSessionUserId == null) {
          setSessionExpired(true);
        } else {
          setRequestMissing(true);
        }
        clearStaleLoadError();
        return;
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
        return;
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
        setMatches([]);
        setRequestExpired(true);
        clearStaleLoadError();
        return;
      }

      const { data, error: matchError } = await db.rpc(
        'find_matching_trips',
        { p_intent_id: intentId },
      );

      if (stale()) return;
      if (matchError) {
        throw matchError;
      }

      setMatches((data ?? []) as unknown as MatchRow[]);
      clearStaleLoadError();
    } catch (caughtError) {
      if (stale()) return;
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
      // results; the next sweep retries in 20s.
    } finally {
      if (!silent && !stale()) {
        setLoading(false);
      }
    }
  }, [intentId]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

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
    setStartingLobby(false);
    actionLockRef.current = null;
    offerGateSeqRef.current += 1;
    offerGateInFlightRef.current = 0;
    offerGateVehicleRef.current = null;
    offerSeatsTouchedRef.current = false;
    setOfferVehicle(null);
    setOfferVehicleError(false);
    setOfferSub(null);
    setOfferSubError(false);
    setOfferLoading(false);
    setOfferSeats('3');
    setOfferPrice('');
    setOffering(false);
    setOfferError(null);
    void loadMatches();
  });

  // Radar sweep (same 20s cadence as the /home sonar, Taha 2026-12-10):
  // the empty state promises «الرادار شغّال، وممكن حد يظهر على خطك في أي
  // لحظة» — without this the page never re-checked and the claim was
  // false. Paused while an action is in flight or the tab is hidden.
  useEffect(() => {
    if (
      !intent ||
      intent.status !== 'searching' ||
      previewMode ||
      requestExpired
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (reservingId !== null || startingLobby || offering) return;
      void loadMatches(true);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [
    intent,
    previewMode,
    requestExpired,
    reservingId,
    startingLobby,
    offering,
    loadMatches,
  ]);

  // Load the driver's verified car + subscription state when this is a
  // driver offer intent (same gate reader as /commute/new). Keyed on the
  // intent's primitive fields, NOT the intent object: the 20s radar poll
  // replaces the intent object every sweep, which used to re-run this
  // load each time — flashing the loading state over the offer form and
  // resetting the seats the driver had picked.
  const offerIntentUserId =
    intent?.preferred_mode === 'driver_carpool' ? intent.user_id : null;
  const loadOfferGate = useCallback(
    async (silent = false) => {
      if (!offerIntentUserId || role !== 'driver_verified') {
        if (!silent) {
          offerGateVehicleRef.current = null;
          setOfferVehicle(null);
          setOfferVehicleError(false);
          setOfferSub(null);
          setOfferSubError(false);
          setOfferLoading(false);
        }
        return;
      }
      // Gemini GO-WITH-EDITS: never start (or commit) a silent refresh
      // while an action holds the lock; dedupe focus+visibility bursts.
      if (
        silent &&
        (actionLockRef.current !== null || offerGateInFlightRef.current !== 0)
      ) {
        return;
      }
      const db = getDb();
      if (!db) {
        if (!silent) {
          setOfferVehicleError(false);
          setOfferSubError(false);
          setOfferLoading(false);
        }
        return;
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
        const [vehicleRes, subRes] = await Promise.all([
          db
            .from('vehicles')
            .select(
              'id,driver_id,make,model,model_year,color,plate_number,max_passenger_seats',
            )
            .eq('driver_id', offerIntentUserId)
            .eq('verification_status', 'verified')
            .order('created_at', { ascending: false })
            .limit(1),
          db
            .from('driver_subscriptions')
            .select('*')
            .eq('user_id', offerIntentUserId)
            .order('created_at', { ascending: false })
            .limit(4),
        ]);
        if (!current()) return;
        if (silent && actionLockRef.current !== null) return;
        if (vehicleRes.error || subRes.error) {
          throw vehicleRes.error ?? subRes.error;
        }
        const car =
          ((vehicleRes.data ?? [])[0] as unknown as OfferVehicle) ?? null;
        const hadVehicle = offerGateVehicleRef.current !== null;
        offerGateVehicleRef.current = car;
        setOfferVehicle(car);
        if (car && (!silent || (!hadVehicle && !offerSeatsTouchedRef.current))) {
          setOfferSeats(
            String(Math.max(1, Math.min(3, car.max_passenger_seats))),
          );
        }
        // Early renewal: the latest row may be next month's renewal
        // proof while the current month is still active — the gate
        // must read the row covering now, not the newest row.
        const subRows = (subRes.data ?? []) as unknown as DriverSubscription[];
        setOfferSub(
          coveringSubscription(subRows) ??
            subRows.find(
              (row) =>
                row.status === 'proof_submitted' ||
                row.status === 'awaiting_payment',
            ) ??
            subRows[0] ??
            null,
        );
        setOfferVehicleError(false);
        setOfferSubError(false);
      } catch {
        // Silent refresh keeps the last good gate state; next tick retries.
        if (!silent && current()) {
          setOfferVehicle(null);
          setOfferVehicleError(true);
          setOfferSub(null);
          setOfferSubError(true);
        }
      } finally {
        if (offerGateInFlightRef.current === seq) {
          offerGateInFlightRef.current = 0;
        }
        if (!silent && current()) setOfferLoading(false);
      }
    },
    [offerIntentUserId, role],
  );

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
    (!subscriptionIsActive(offerSub) || !offerVehicle);
  useEffect(() => {
    if (!offerGateBlocking) return;
    const refreshSilently = () => {
      if (document.visibilityState !== 'visible') return;
      void loadOfferGate(true);
    };
    const intervalId = window.setInterval(refreshSilently, 10_000);
    window.addEventListener('focus', refreshSilently);
    document.addEventListener('visibilitychange', refreshSilently);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshSilently);
      document.removeEventListener('visibilitychange', refreshSilently);
    };
  }, [offerGateBlocking, loadOfferGate]);

  const showNoRequestState = !intentId || requestMissing;
  const requestStepComplete =
    Boolean(intent) &&
    !showNoRequestState &&
    !requestEnded &&
    !requestExpired;
  const journeySteps = [
    {
      number: '١',
      label: 'اطلب',
      completed: requestStepComplete,
      current: !requestStepComplete,
    },
    {
      number: '٢',
      label: 'اختار',
      completed: false,
      current: requestStepComplete,
    },
    {
      number: '٣',
      label: 'التأكيد والتحرك',
      completed: false,
      current: false,
    },
  ];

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
        console.warn(
          `Could not consume commute intent ${intentToConsume.id} after trip creation`,
          consumeError,
        );
      }
    } catch (consumeError) {
      console.warn(
        `Could not consume commute intent ${intentToConsume.id} after trip creation`,
        consumeError,
      );
    }
  }

  async function reserveSeat(match: MatchRow) {
    if (!intent) {
      return;
    }
    const lockToken = acquireActionLock();
    if (!lockToken) return;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;

    setReservingId(match.trip_id);
    setError(null);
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
        });

        if (reserveError) {
          throw reserveError;
        }
      }

      if (stale()) return;
      router.push(`/trips/${encodeURIComponent(match.trip_id)}/lobby`);
    } catch (e) {
      if (stale()) return;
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
        setError('وقت حجز المشوار ده خلص. جرّب مشوار تاني أو حدّث النتائج.');
      } else if (/own trip/i.test(message)) {
        setError('دي رحلتك انت، مينفعش تحجز مقعد فيها.');
      } else if (/not verified|temporarily restricted/i.test(message)) {
        setVerificationBlock(true);
      } else if (/already reserved/i.test(message)) {
        setError('إنت حاجز مكانك في الرحلة دي أصلًا. شوفها في «رحلاتي».');
      } else if (/no longer searching/i.test(message)) {
        setError('طلب المشوار ده مبقاش شغال. شوف رحلتك في «رحلاتي» أو اعمل طلب جديد.');
      } else if (/no longer accepting/i.test(message)) {
        setError('الرحلة دي اكتملت أو قفلت خلاص.');
      } else if (/blocked user/i.test(message)) {
        setError('فيه حظر بينك وبين صاحب الرحلة، فمش هينفع تحجز فيها.');
      } else {
        setError('المكان ما اتحجزش. ممكن يكون اتملى، جرّب مشوار تاني أو حدّث النتائج.');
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
      const boardingPin = String(Math.floor(1000 + Math.random() * 9000));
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
        .limit(1);

      if (stale()) return;
      if (pointError) {
        throw pointError;
      }

      const meetupPoint =
        ((pointData ?? []) as unknown as MeetupPointRow[])[0] ?? null;

      if (!meetupPoint) {
        setError('لسه مفيش نقطة مقابلة متاحة لجامعتك. جرّب كمان شوية.');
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
          boarding_pin: boardingPin,
          share_token: randomShareToken(),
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
          console.warn(`Orphan trip cleanup did not delete trip ${createdTrip.id}`);
        }
        throw participantError;
      }

      if (stale()) return;
      await consumeIntentAfterTripCreation(intent);

      if (stale()) return;
      router.push(`/trips/${encodeURIComponent(createdTrip.id)}/lobby`);
    } catch (caughtError) {
      if (stale()) return;
      const caughtMessage = String(
        (caughtError as { message?: unknown } | null)?.message ?? "",
      );
      if (/already have an active trip/i.test(caughtMessage)) {
        setError('عندك رحلة فعالة بالفعل — سيب الجروب الحالي الأول وبعدين ابدأ لوبي جديد.');
      } else if (/trip_creation_rate_limited/i.test(caughtMessage)) {
        setError('عملت رحلات كتير في وقت قصير — استنى شوية وبعدين جرب تاني.');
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

    const price = Number(normalizeDigits(offerPrice));
    if (offerPrice.trim() === '' || !Number.isFinite(price) || price <= 0) {
      setOfferError('اكتب سعر كرسي أكبر من صفر بالجنيه.');
      releaseActionLock(lockToken);
      return;
    }
    if (price > 5000) {
      setOfferError('سعر المقعد لازم يكون ٥٠٠٠ جنيه أو أقل.');
      releaseActionLock(lockToken);
      return;
    }

    setOffering(true);

    try {
      const db = getDb();
      const boardingPin = String(Math.floor(1000 + Math.random() * 9000));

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
        .limit(1);

      if (stale()) return;
      if (pointError) {
        throw pointError;
      }

      const meetupPoint =
        ((pointData ?? []) as unknown as MeetupPointRow[])[0] ?? null;

      if (!meetupPoint) {
        setOfferError('لسه مفيش نقطة مقابلة متاحة لجامعتك. جرّب كمان شوية.');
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
          boarding_pin: boardingPin,
          share_token: randomShareToken(),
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
        if (stale()) return;
        // Same orphan guard as the split lobby: no driver row, no trip.
        // تحقّق من حذف الرحلة فعليًا قبل رمي الخطأ الأصلي.
        const { data, error } = await db
          .from('trips')
          .delete()
          .eq('id', createdTrip.id)
          .select('id');
        if (error || !data || data.length === 0) {
          console.warn(`Orphan trip cleanup did not delete trip ${createdTrip.id}`);
        }
        throw driverParticipantError;
      }

      if (stale()) return;
      await consumeIntentAfterTripCreation(intent);

      if (stale()) return;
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
        setOfferError(
          'اشتراكك الشهري مش شغال أو خلص. فعّله بـ ٢٠٠ جنيه من صفحة الاشتراك وبعدين اعرض رحلتك.',
        );
      } else if (/verified_vehicle_required/i.test(caughtMessage)) {
        setOfferError(
          'عربيتك لسه مش موثّقة — أول ما تتوثّق هتقدر تعرض رحلات بيها.',
        );
      } else if (/already have an active trip/i.test(caughtMessage)) {
        setOfferError('عندك رحلة فعالة بالفعل — سيب الجروب الحالي الأول وبعدين اعرض واحدة جديدة.');
      } else if (/trip_creation_rate_limited/i.test(caughtMessage)) {
        setOfferError('عملت رحلات كتير في وقت قصير — استنى شوية وبعدين جرب تاني.');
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
  const offerProofPending = offerSub?.status === 'proof_submitted';

  // Shown above the subscription gate too (Gemini 3.1 Pro spec,
  // 2026-12-15): the verified car proves the driver is ready — the
  // subscription is the final unlock, not an administrative wall.
  const offerCarCard = offerVehicle ? (
    <p className="rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-4 py-3.5 text-[15px] font-bold">
      {selectedOfferVehicle?.make} {selectedOfferVehicle?.model}
      <span className="mt-0.5 block text-[13px] font-bold text-[#9BAEB3]">
        عربيتك الوحيدة • {selectedOfferVehicle?.plate_number} • موثّقة
      </span>
    </p>
  ) : null;

  const driverOffer = showDriverOffer ? (
    <section className="rounded-2xl border border-[rgba(255,150,5,0.4)] bg-[rgba(255,150,5,0.12)] p-4 text-start shadow-sm">
      <span className="fs-eyebrow">رحلة سائق موثّق</span>
      <h2 className="mt-3 text-[22px] font-bold leading-snug">اعرض رحلتك كسائق</h2>
      {/* Intro pitch only in the unlocked form state — in the gated
          state the gate body carries the same value line, so showing
          both would repeat it twice in one card (Gemini spec). */}
      {offerSubActive && offerVehicle && !offerLoading ? (
        <p className="mt-2 text-sm font-semibold leading-7 text-[#9BAEB3]">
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
          <p className="font-bold text-[#9BAEB3]">بنجهّز عربيتك واشتراكك…</p>
          <div className="fs-skeleton h-[68px] w-full" />
          <div className="fs-skeleton h-[52px] w-full" />
        </div>
      ) : offerVehicleError || offerSubError ? (
        <div
          role="alert"
          className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm leading-7 text-red-800"
        >
          <p>معرفناش نحمّل بيانات عربيتك واشتراكك دلوقتي.</p>
          <button
            type="button"
            onClick={() => {
              setOfferError(null);
              setOfferVehicleReload((reload) => reload + 1);
            }}
            className="tap mt-3 inline-flex min-h-[44px] items-center rounded-2xl bg-[#FF9605] px-5 py-2.5 text-sm font-bold text-[#171717]"
          >
            حاول تاني
          </button>
        </div>
      ) : !offerVehicle ? (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">
          <p>
            لسه مفيش عربية موثّقة على حسابك. سجّل عربيتك الأول عشان تقدر
            تعرض رحلة.
          </p>
          <Link
            href="/driver/vehicles"
            className="tap mt-3 inline-flex min-h-[44px] items-center rounded-2xl bg-[#FF9605] px-5 py-2.5 text-sm font-bold text-[#171717]"
          >
            سجّل عربيتك
          </Link>
        </div>
      ) : !offerSubActive ? (
        <div className="mt-4 space-y-3">
          {offerCarCard}
          {offerError && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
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
                  offerProofPending
                    ? 'bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]'
                    : 'bg-[rgba(255,150,5,0.15)] text-[#FF9605]'
                }`}
              >
                {offerProofPending ? (
                  <Clock3 aria-hidden="true" className="h-5 w-5" />
                ) : (
                  <Wallet aria-hidden="true" className="h-5 w-5" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold">
                  {offerProofPending
                    ? 'إثبات دفع الاشتراك بيتراجع'
                    : 'فعّل اشتراكك عشان تعرض رحلتك'}
                </p>
                {offerSub?.status === 'rejected' ? (
                  <p className="mt-1 text-xs font-bold leading-relaxed text-[#F87171]">
                    طلب الاشتراك اللي فات اترفض — تقدر تبعت إثبات دفع جديد.
                  </p>
                ) : null}
                <p className="mt-1 text-xs font-semibold leading-relaxed text-[var(--fs-text-muted)]">
                  {offerProofPending
                    ? 'أول ما الإدارة تأكد الدفع هتقدر تعرض رحلتك من هنا على طول وتاخد الأجرة كاش كاملة.'
                    : '٢٠٠ جنيه في الشهر بس، ودي الحاجة الوحيدة اللي بنكسب منها. أجرة كل مشوار بتاخدها كاملة كاش من الركاب لما توصّلهم — من غير أي نسبة.'}
                </p>
              </div>
            </div>
            <Link
              href="/driver/subscription"
              className={
                offerProofPending
                  ? 'tap mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--fs-border)] bg-transparent px-4 py-2.5 text-sm font-semibold transition'
                  : 'tap mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#FF9605] px-4 py-2.5 text-sm font-bold text-[#171717] transition'
              }
            >
              {offerProofPending
                ? 'شوف حالة الاشتراك'
                : 'اشترك بـ ٢٠٠ جنيه في الشهر'}
            </Link>
            <p className="mt-2 text-center text-[11px] font-semibold text-[var(--fs-text-muted)]">
              تقدر برضه تكمل تشوف السواقين المتاحين تحت كراكب.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {offerCarCard}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#9BAEB3]">
                المقاعد الفاضية
              </span>
              {/* Text + inputMode, not type="number": number inputs sanitize
                  Arabic-Indic digits (٣) to empty before onChange sees them.
                  Same pattern as the meetup PIN; range checked in JS above. */}
              <input
                inputMode="numeric"
                dir="ltr"
                value={offerSeats}
                onChange={(event) => { offerSeatsTouchedRef.current = true; setOfferSeats(normalizeDigits(event.target.value)); }}
                className="fs-field text-center !text-[18px] !font-bold"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-[#9BAEB3]">
                سعر المقعد (ج.م)
              </span>
              <input
                inputMode="decimal"
                dir="ltr"
                value={offerPrice}
                onChange={(event) => setOfferPrice(normalizeDigits(event.target.value))}
                placeholder="مثال: ٤٠"
                className="fs-field text-center !text-[18px] !font-bold"
              />
            </label>
          </div>

          <div className="fs-fare-preview flex items-center justify-between gap-3" aria-live="polite">
            <span className="text-[13.5px] font-extrabold leading-6">
              لو الكراسي اتملت، هتاخد
              <span className="block text-[12px] font-bold text-[#9BAEB3]">كاش كله ليك — من غير نسبة</span>
            </span>
            <span className="shrink-0 text-[24px] font-bold leading-none text-[#34D399]">
              {Number.isFinite(Number(normalizeDigits(offerSeats))) && Number.isFinite(Number(normalizeDigits(offerPrice))) && offerPrice.trim() !== ''
                ? `${formatArabicNumber(Number(normalizeDigits(offerSeats)) * Number(normalizeDigits(offerPrice)))} ج`
                : '— ج'}
            </span>
          </div>

          {offerError && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
            >
              {offerError}
            </p>
          )}

          <button
            type="button"
            onClick={() => void startDriverOffer()}
            disabled={anyActionBusy}
            className="tap w-full rounded-2xl bg-[#FF9605] px-5 py-4 text-[16px] font-bold text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00] disabled:opacity-60"
          >
            {offering ? 'بننشر رحلتك على السونار…' : 'انشر الرحلة وادخل اللوبي'}
          </button>
        </div>
      )}
    </section>
  ) : null;

  return (
    <main
      dir="rtl"
      lang="ar"
      className="px-4 pb-28 pt-6 md:pb-10"
    >
      <div className="mx-auto w-full max-w-[560px]">
        <nav
          aria-label="مراحل المشوار"
          className="mb-5 border-b border-[var(--fs-border)] pb-3"
        >
          <ol className="flex items-center gap-2">
            {journeySteps.map((step, stepIndex) => (
              <li
                key={step.label}
                aria-current={step.current ? 'step' : undefined}
                className={`flex items-center gap-2 ${stepIndex < journeySteps.length - 1 ? 'flex-1' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                    step.completed
                      ? 'bg-[var(--fs-success)] text-white'
                      : step.current
                        ? 'border-2 border-[#FF9605] bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]'
                        : 'border border-[var(--fs-border)] text-[var(--fs-text-subtle)]'
                  }`}
                >
                  {step.completed ? (
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  ) : step.current ? (
                    <span className="h-2 w-2 rounded-full bg-[#FF9605]" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--fs-text-subtle)]" />
                  )}
                </span>
                <span
                  className={`whitespace-nowrap text-[12px] font-semibold ${
                    step.completed
                      ? 'text-[var(--fs-accent-text)]'
                      : step.current
                        ? 'text-[var(--fs-text)]'
                        : 'text-[var(--fs-text-muted)]'
                  }`}
                >
                  {step.label}
                </span>
                {stepIndex < journeySteps.length - 1 ? (
                  <span aria-hidden="true" className="h-px flex-1 bg-[var(--fs-border)]" />
                ) : null}
              </li>
            ))}
          </ol>
        </nav>

        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-bold leading-[1.25]">مشاوير على خطك</h1>
            <p className="mt-0.5 text-[13px] text-[var(--fs-text-muted)]">
              {sessionExpired
                ? 'انتهت جلستك — سجّل دخول من الأول وجرّب تاني'
                : requestExpired
                  ? 'وقت الطلب خلص'
                  : requestEnded
                    ? 'طلب المشوار ده مبقاش شغال'
                    : intent
                      ? `بندوّر لك على أقرب طريق لـ ${intent.destination_label}`
                      : showNoRequestState
                        ? 'ابدأ بطلب مشوارك عشان نشوف لك أقرب النتائج'
                        : 'بنجهّز أقرب المشاوير ليك'}
            </p>
          </div>
          {!showNoRequestState && !requestEnded && !requestExpired && (
            <button
              type="button"
              onClick={() => void loadMatches()}
              disabled={loading}
              className="tap min-h-[44px] shrink-0 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface)] px-3 text-[13px] font-semibold text-[var(--fs-text)] transition active:scale-[0.98] disabled:opacity-50"
            >
              تحديث
            </button>
          )}
        </div>

        {previewMode && !showNoRequestState && (
          <div className="mb-3 rounded-lg border-s-2 border-[rgba(255,150,5,0.7)] bg-[rgba(255,150,5,0.06)] px-3 py-2 text-xs leading-[1.5] text-[var(--fs-text)]">
            إنت في وضع المعاينة. النتائج دي تجريبية، والحجز وفتح اللوبي هيشتغلوا
            بحالة محلية على جهازك لحد ما الاتصال بالسيرفر يتفعّل.
          </div>
        )}

        {verificationBlock && !showNoRequestState && (
          <div
            role="alert"
            className="mb-5 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950"
          >
            <p className="font-extrabold">حسابك لسه مش موثّق</p>
            <p className="mt-1">
              الحجز وفتح اللوبي بيكملوا أول ما التوثيق يخلص. تابع حالة
              المراجعة من ملفك الشخصي.
            </p>
            <Link
              href="/profile"
              className="mt-2 inline-block font-bold text-sky-700 underline underline-offset-4"
            >
              افتح ملفك الشخصي
            </Link>
          </div>
        )}

        {error && !showNoRequestState && (
          <div
            role="alert"
            className="mb-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold leading-6 text-red-800"
          >
            {error}
          </div>
        )}

        {sessionExpired ? (
          <section className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[rgba(255,150,5,0.12)] text-[#FFB03A]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 className="mt-6 text-2xl font-bold">
              سجّل دخول من الأول
            </h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[#9BAEB3]">
              انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.
            </p>
            <Link
              href={`/auth?mode=signin&redirect=${encodeURIComponent(`/matches?intent=${intentId}`)}`}
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[#FF9605] px-5 text-[15px] font-bold text-[#171717] transition hover:bg-[#E68600] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[rgba(255,150,5,0.25)]"
            >
              تسجيل الدخول
            </Link>
            <div className="mt-5">
              <Link
                href="/home"
                className="inline-flex rounded-lg px-3 py-2 text-sm font-bold text-[#9BAEB3] transition hover:text-[#F2F6F7] focus:outline-none focus:ring-4 focus:ring-slate-100"
              >
                ارجع للرئيسية
              </Link>
            </div>
          </section>
        ) : showNoRequestState ? (
          <section className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[rgba(255,150,5,0.12)] text-[#FFB03A]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 className="mt-6 text-2xl font-bold">
              لسه مفيش طلب مشوار شغّال
            </h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[#9BAEB3]">
              ابدأ طلب جديد وحدّد وجهتك ومعادك، وبعدها هنقدر ندوّر لك على
              أقرب المشاوير على خطك.
            </p>
            <Link
              href="/commute/new"
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[#FF9605] px-5 text-[15px] font-bold text-[#171717] transition hover:bg-[#E68600] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[rgba(255,150,5,0.25)]"
            >
              ابدأ مشوار جديد
            </Link>
            <div className="mt-5">
              <Link
                href="/home"
                className="inline-flex rounded-lg px-3 py-2 text-sm font-bold text-[#9BAEB3] transition hover:text-[#F2F6F7] focus:outline-none focus:ring-4 focus:ring-slate-100"
              >
                ارجع للرئيسية
              </Link>
            </div>
          </section>
        ) : requestExpired ? (
          <section className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[rgba(255,150,5,0.12)] text-[#FFB03A]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 className="mt-6 text-2xl font-bold">وقت الطلب خلص</h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[#9BAEB3]">
              وقت طلب المشوار ده خلص، فمبقاش ينفع تحجز أو تبدأ لوبي منه.
              اعمل طلب جديد عشان ندوّر لك على مشاوير طالعة دلوقتي.
            </p>
            <Link
              href="/commute/new"
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[#FF9605] px-5 text-[15px] font-bold text-[#171717] transition hover:bg-[#E68600] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[rgba(255,150,5,0.25)]"
            >
              ابدأ مشوار جديد
            </Link>
            <div className="mt-5">
              <Link
                href="/home"
                className="inline-flex rounded-lg px-3 py-2 text-sm font-bold text-[#9BAEB3] transition hover:text-[#F2F6F7] focus:outline-none focus:ring-4 focus:ring-slate-100"
              >
                ارجع للرئيسية
              </Link>
            </div>
          </section>
        ) : requestEnded ? (
          <section className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-[rgba(255,150,5,0.12)] text-[#FFB03A]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 className="mt-6 text-2xl font-bold">
              طلب المشوار ده مبقاش شغال
            </h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-[#9BAEB3]">
              ممكن تكون حجزت مقعدك خلاص، أو الطلب خلص — شوف رحلتك في «رحلاتي»،
              أو اعمل طلب مشوار جديد.
            </p>
            <Link
              href="/trips/mine"
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[#FF9605] px-5 text-[15px] font-bold text-[#171717] transition hover:bg-[#E68600] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[rgba(255,150,5,0.25)]"
            >
              رحلاتي
            </Link>
            <div className="mt-5">
              <Link
                href="/commute/new"
                className="inline-flex rounded-lg px-3 py-2 text-sm font-bold text-[#9BAEB3] transition hover:text-[#F2F6F7] focus:outline-none focus:ring-4 focus:ring-slate-100"
              >
                ابدأ مشوار جديد
              </Link>
            </div>
          </section>
        ) : loading ? (
          <div className="space-y-3.5" aria-label="بنلف على المشاوير القريبة منك">
            {[0, 1, 2].map((i) => (
              <div key={i} className="fs-premium-card space-y-3 p-5">
                <div className="fs-skeleton h-6 w-28" />
                <div className="fs-skeleton h-8 w-2/3" />
                <div className="fs-skeleton h-4 w-1/2" />
                <div className="fs-skeleton h-[52px] w-full" />
              </div>
            ))}
            <p className="pt-1 text-center text-sm font-extrabold text-[#9BAEB3]">
              بنلف على المشاوير القريبة منك…
            </p>
          </div>
        ) : matches.length > 0 ? (
          <div className="space-y-4">
            {driverOffer}
            {matches.map((match, matchIndex) => {
              const percentage = matchPercentage(match.score);
              const seats = Number(match.seats_available);
              const seatsNeeded = Number(intent?.seats_needed ?? 1);
              const notEnoughSeats =
                Number.isFinite(seatsNeeded) && seatsNeeded > seats;

              return (
                <motion.article
                  key={match.trip_id}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    type: "spring",
                    stiffness: 260,
                    damping: 28,
                    delay: matchIndex * 0.045,
                  }}
                  className="fs-premium-card p-4 transition hover:!border-[rgba(255,150,5,0.5)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-bold ${
                        match.trip_mode === 'driver_carpool'
                          ? 'bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]'
                          : 'bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]'
                      }`}
                    >
                      {match.trip_mode === 'driver_carpool' ? (
                        <>
                          <Car className="h-3.5 w-3.5" aria-hidden="true" />
                          سائق موثّق
                        </>
                      ) : (
                        <>
                          <Users className="h-3.5 w-3.5" aria-hidden="true" />
                          جروب طلبة
                        </>
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[rgba(52,211,153,0.25)] bg-[var(--fs-teal-soft)] px-2.5 py-1 text-[12px] font-bold text-[var(--fs-accent-text)]">
                      <span dir="ltr" className="tabular-nums">
                        {formatArabicNumber(percentage)}٪
                      </span>
                      تطابق
                    </span>
                  </div>

                  <div className="mt-3.5 flex gap-3">
                    <div className="flex flex-col items-center pt-1" aria-hidden="true">
                      <span className="h-2.5 w-2.5 rounded-full border-2 border-[#FF9605] bg-[var(--fs-surface)]" />
                      <span className="my-1 w-[1.5px] flex-1 bg-[var(--fs-border)]" />
                      <span className="h-2.5 w-2.5 rounded-full bg-[var(--fs-teal)]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold leading-6 text-[var(--fs-text-muted)]">
                        من جامعة هليوبوليس • التحرك{' '}
                        <span dir="ltr" className="font-bold text-[var(--fs-text)] tabular-nums">
                          {formatDeparture(match.departure_window_start)}
                        </span>
                      </p>
                      <h2 className="mt-1.5 text-[18px] font-bold leading-[1.3]">
                        {match.destination_label}
                      </h2>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--fs-border)] pt-2.5">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <p className="leading-6">
                        {match.price_per_seat_egp == null ? (
                          <span className="text-[16px] font-bold">بعد المشوار</span>
                        ) : (
                          <>
                            <span dir="ltr" className="text-[20px] font-bold tabular-nums">
                              {formatArabicNumber(Number(match.price_per_seat_egp))} ج.م
                            </span>{' '}
                            <span className="text-[12px] text-[var(--fs-text-muted)]">/ كرسي</span>
                          </>
                        )}
                      </p>
                      <p
                        className={`text-[12.5px] font-semibold leading-4 ${
                          seats > 0 ? 'text-[var(--fs-accent-text)]' : 'text-[var(--fs-text-muted)]'
                        }`}
                      >
                        {seats < 1
                          ? 'المشوار اتملى'
                          : seats === 1
                            ? 'متاح مكان واحد بس'
                            : `متاح ${formatSeatCount(seats)}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void reserveSeat(match)}
                      disabled={
                        anyActionBusy || seats < 1 || notEnoughSeats
                      }
                      className="tap h-[46px] shrink-0 self-center rounded-xl bg-[#FF9605] px-4 text-[14px] font-bold text-[#171717] shadow-sm transition hover:bg-[#E68600] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {reservingId === match.trip_id
                        ? 'بنحجز مكانك…'
                        : seats < 1
                          ? 'المشوار اتملى'
                          : notEnoughSeats
                            ? `مش كفاية — متاح ${formatSeatCount(seats)} بس`
                            : 'احجز كرسي'}
                    </button>
                  </div>
                </motion.article>
              );
            })}
            <div className="pt-2 text-center">
              <p className="text-sm font-semibold text-[#9BAEB3]">
                مش لاقي اللي يناسبك بالظبط؟
              </p>
              <button
                type="button"
                onClick={() => void startSplitLobby()}
                disabled={anyActionBusy}
                className="tap mt-3 min-h-[48px] w-full max-w-md rounded-xl border border-[var(--fs-teal)] bg-[var(--fs-surface)] px-5 text-[14px] font-bold text-[var(--fs-accent-text)] transition hover:bg-[var(--fs-teal-soft)] active:scale-[0.99] disabled:opacity-60"
              >
                {startingLobby ? 'بنجهّز اللوبي…' : 'ابدأ لوبي تقسيم جديد والناس تنضم ليك'}
              </button>
            </div>
          </div>
        ) : intent ? (
          <section className="fs-premium-card px-5 py-8 text-center sm:px-10">
            <div className="relative mx-auto flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-[var(--fs-teal-soft)]">
              <div className="absolute h-14 w-14 animate-ping rounded-full border border-[rgba(52,211,153,0.4)] motion-reduce:animate-none" />
              <div className="absolute h-16 w-16 rounded-full border border-[rgba(52,211,153,0.3)]" />
              <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[var(--fs-teal)] text-white shadow-lg">
                <Radar className="h-5 w-5" aria-hidden="true" />
              </div>
            </div>
            <h2 className="mt-4 text-[16px] font-bold">لسه مفيش مشوار مناسب</h2>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-6 text-[var(--fs-text-muted)]">
              الرادار شغّال، وممكن حد يظهر على خطك في أي لحظة. ولو مستعجل،
              افتح لوبي تقسيم جديد والناس تنضم ليك.
            </p>
            {driverOffer}
            <button
              type="button"
              onClick={() => void startSplitLobby()}
              disabled={anyActionBusy}
              className="tap mt-5 min-h-[48px] w-full max-w-md rounded-xl bg-[var(--fs-teal)] px-5 text-[14px] font-bold text-white transition active:scale-[0.99] disabled:opacity-60"
            >
              {startingLobby ? 'بنجهّز اللوبي…' : 'ابدأ لوبي تقسيم جديد'}
            </button>
          </section>
        ) : error ? (
          // The intent SELECT itself failed (network/500): intent is still
          // null, so without this arm the chain rendered nothing under the
          // error banner. Offer the same retry the header button does.
          <section className="fs-premium-card px-5 py-12 text-center sm:px-10">
            <h2 className="text-2xl font-bold">
              مش قادرين نوصل لنتائج المطابقة دلوقتي
            </h2>
            <button
              type="button"
              onClick={() => void loadMatches()}
              disabled={loading}
              className="tap mx-auto mt-7 flex w-full max-w-sm items-center justify-center min-h-[52px] rounded-xl bg-[#FF9605] px-5 text-[15px] font-bold text-[#171717] transition hover:bg-[#E68600] active:scale-[0.99] disabled:opacity-50"
            >
              تحديث
            </button>
          </section>
        ) : null}
      </div>
    </main>
  );
}

export default function MatchesPage() {
  return (
    <Suspense
      fallback={
        <main
          dir="rtl"
          lang="ar"
          className="mx-auto w-full max-w-[560px] px-4 pt-6"
          aria-label="بنجهّز نتائجك"
        >
          <div className="space-y-3.5">
            <div className="fs-skeleton h-24 w-full" />
            <div className="fs-skeleton h-44 w-full" />
            <div className="fs-skeleton h-44 w-full" />
          </div>
        </main>
      }
    >
      <MatchesContent />
    </Suspense>
  );
}

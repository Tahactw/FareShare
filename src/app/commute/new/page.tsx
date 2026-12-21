'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { getDb, getLiveSessionUserId, getSessionUser, isBackendConfigured } from '@/lib/backend';
import { useAuthIdentityInvalidation } from '@/lib/useAuthIdentityInvalidation';
import { usePolling } from '@/lib/usePolling';
import { useUserRole } from '@/lib/useUserRole';
import { haptic } from '@/lib/haptics';
import { generateBoardingPin } from '@/lib/boarding-pin';
import { sanitizeDestinationLabel } from '@/lib/trip-share';
import { capCodePoints } from '@/lib/invisible-controls';
import { useToast } from '@/components/Toast';
import CommuteNewLoading from './loading';
import { isIntentExpired } from '@/lib/intent-expiry';
import { isOffline, offlineActionMessage } from '@/lib/offline';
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
import { subscriptionHasExpired } from '@/lib/subscription-renewal-reminder';
import {
  isMeetupPointId,
  resolveRepeatPrefill,
} from '@/lib/repeat-last-trip';
import {
  BadgeCheck,
  Car,
  Clock3,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';

type ModePreference = 'either' | 'driver_carpool' | 'rider_split';
type TripDirection = 'campus_to_home' | 'home_to_campus';

type Corridor = {
  label: string;
  lat: number;
  lng: number;
};

type ExistingIntent = { id: string; destination_label: string; departure_window_start: string | null };

type CommuteDraft = {
  mode: ModePreference;
  direction: TripDirection;
  destination: string;
  destinationPoint: string | null;
  selectedCorridor: string | null;
  seatsNeeded: number;
  genderPolicy: string;
  maxWaitMinutes: number;
};

const DRAFT_STORAGE_KEY = 'fareshare_commute_draft';

// localStorage can throw synchronously (private mode, quota, storage
// blocked). The campus/user ids stored here are hints only — the live
// session and the profile lookup below are authoritative — so a failed
// hint read/write must never abort this mount effect before preview
// resolution, draft restore, deep links, and setStorageChecked(true)
// run, nor swallow a campus id the backend already resolved. Same
// pattern as AuthClient's storeHint (#346).
function readHint(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storeHint(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Hint only; state and the session proceed without it.
  }
}

// The two driver-gate notices (role-gate effect below). They are constants
// so the effect can tell which notice is on screen when the role moves on
// while the tab stays open.
const DRIVER_PENDING_NOTICE =
  'طلبك كسائق لسه قيد المراجعة — بعد اعتمادك وتوثيق عربيتك وتفعيل اشتراك الشهر هتقدر تنشر رحلات.';
const DRIVER_ONLY_NOTICE =
  'وضع السائق للسائقين الموثّقين بس. لو عندك عربية، سجّل كسائق من صفحة عربيتي.';

// Taha 2026-12-20: «ضيف أخرى ومكان يكتبوا فيه لو فيه مكان ثاني» —
// free-text destination when none of the fixed zones fit. The written
// name is stored as destination_label (free text, DB cap 200) and
// shown as-is on sonar/lobby/lists; no schema change needed.
const OTHER_DESTINATION = 'أخرى';
const CUSTOM_DESTINATION_MAX = 50;
// Written destinations have no fixed point; destination_point is
// NOT NULL and pinned by DB CHECK/guard to this campus-area
// fallback for non-corridor labels (migration 20261220140000).
const CUSTOM_DESTINATION_POINT = 'POINT(31.34 30.0511)';

const CORRIDORS: Corridor[] = [
  { label: 'مدينة نصر', lat: 30.0566, lng: 31.326 },
  { label: 'الكوربة ومصر الجديدة', lat: 30.0919, lng: 31.3256 },
  { label: 'التجمع الخامس', lat: 30.0074, lng: 31.4289 },
  { label: 'المعادي', lat: 29.9602, lng: 31.2769 },
  { label: 'الدقي والزمالك', lat: 30.0383, lng: 31.2119 },
  { label: 'الرحاب', lat: 30.0561, lng: 31.4873 },
  { label: 'مدينتي', lat: 30.0917, lng: 31.63 },
  { label: 'العبور', lat: 30.2290, lng: 31.4733 },
];

const MODE_OPTIONS: Array<{
  value: ModePreference;
  label: string;
  description: string;
}> = [
  // No 'either' option: it promised driver matching but routed to the
  // rider_split group flow (isDriverOffer is driver_carpool-only).
  {
    value: 'driver_carpool',
    label: 'أسوق بعربيتي',
    description:
      'انشر رحلتك من هنا بعربيتك الموثّقة واشتراكك الشغال: منطقتك، كراسيك الفاضية، وسعر الكرسي. الأجرة كلها ليك كاش لما توصّلهم — ما فيش نسبة.',
  },
  {
    value: 'rider_split',
    label: 'أركب مع جروب',
    description: 'ابدأ جروب طلبة على خطك واستنى زمايلك ينضموا ليك في الجروب.',
  },
];

type DriverVehicle = {
  id: string;
  make: string;
  model: string;
  model_year: number | null;
  color: string | null;
  plate_number: string;
  max_passenger_seats: number;
  verification_status: string;
};

const moneyFmt = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 });
const numFmt = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 0 });

// Outcome of the live driver_status gate at submit (PR #94 pattern):
// 'verified' → proceed with the driver insert; 'pending' → driver application
// still under review; 'blocked' → driver account suspended/rejected;
// 'not-driver' → never verified as a driver; 'no-profile' → no profile row;
// 'fallback' → the live read did not run or failed, use the mount-time role.
type LiveDriverGate =
  | 'verified'
  | 'pending'
  | 'blocked'
  | 'not-driver'
  | 'no-profile'
  | 'fallback';

function classifyLiveDriverStatus(
  liveDriverStatus: string | null | undefined,
): LiveDriverGate {
  if (liveDriverStatus === undefined) return 'fallback';
  if (liveDriverStatus === null) return 'no-profile';
  if (liveDriverStatus === 'verified') return 'verified';
  if (liveDriverStatus === 'pending_review') return 'pending';
  if (liveDriverStatus === 'suspended' || liveDriverStatus === 'rejected') return 'blocked';
  return 'not-driver';
}

function NewCommutePageInner() {
  const router = useRouter();
  const toast = useToast();

  const { role, profile } = useUserRole();

  const [mode, setMode] = useState<ModePreference>('rider_split');
  // Product rule (Taha, 2026-12-09): every trip starts at the university,
  // so there is no direction choice anymore.
  const direction: TripDirection = 'campus_to_home';
  const [destination, setDestination] = useState('');
  const [destinationPoint, setDestinationPoint] = useState<string | null>(null);
  const [selectedCorridor, setSelectedCorridor] = useState<string | null>(null);
  const [seatsNeeded, setSeatsNeeded] = useState(1);
  const [genderPolicy, setGenderPolicy] = useState('any');
  const [maxWaitMinutes, setMaxWaitMinutes] = useState(15);

  const [campusId, setCampusId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [storageChecked, setStorageChecked] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [driverNotice, setDriverNotice] = useState<string | null>(null);
  // Repeat-last-trip prefill (#816): the notice makes the prefill (or
  // the draft winning over it) visible instead of silent, and the
  // meetup id from the student's last trip is honoured at submit
  // only after re-validating it for this campus (see
  // resolveMeetupPointId in handleSubmit).
  const [repeatNotice, setRepeatNotice] = useState<string | null>(null);
  const repeatMeetupIdRef = useRef<string | null>(null);
  const [existingIntent, setExistingIntent] = useState<ExistingIntent | null>(null);
  const [cancellingIntent, setCancellingIntent] = useState(false);
  // Issue #799: replacement trip published but retiring the old searching
  // intent afterwards could not be confirmed. Keep the trip id so the
  // banner button retries ONLY the retirement — never a second publish.
  const [publishedReplacementTripId, setPublishedReplacementTripId] =
    useState<string | null>(null);
  // Driver publish (Taha 2026-12-15: create-trip «كلها غلط وليس متظبطة»):
  // the whole driver flow lives on THIS page — one car, seats, price,
  // subscription state — and publishes straight to the sonar/lobby.
  const [driverVehicle, setDriverVehicle] = useState<DriverVehicle | null>(null);
  const [driverGateLoading, setDriverGateLoading] = useState(false);
  const [driverGateError, setDriverGateError] = useState(false);
  const [driverSub, setDriverSub] = useState<DriverSubscription | null>(null);
  const [driverGateState, setDriverGateState] =
    useState<DriverGateState>('inactive');
  const [offerSeats, setOfferSeats] = useState(3);
  // Gemini Hydrogen round 1: real default seat price (was placeholder-only,
  // so the earnings preview said «اختار سعر الكرسي» under a visible 40).
  const [offerPrice, setOfferPrice] = useState('40');
  const [priceError, setPriceError] = useState<string | null>(null);
  // Handler epoch (profile/vehicles/lobby pattern): bumped on cross-tab
  // identity invalidation so an in-flight submit/cancel from the previous
  // account cannot graft errors, busy flags, or lobby navigation onto the
  // next account — or resubmit as it.
  const identityEpochRef = useRef(0);
  // Cross-action lock (matches/auth/subscription pattern): submit and
  // retire-old-intent are mutually exclusive ways to spend this form,
  // but submitting/cancellingIntent are state — Enter implicit
  // submission or a fast double-tap re-enters handleSubmit before the
  // disabled button re-renders, and the submit button stayed enabled
  // while retireAndResubmit's cancel was in flight. Concurrent submits
  // race the trip insert (the DB one-active-trip guard rejects the
  // loser only after the winner commits, and its catch grafts an error
  // over success), or graft a false «عندك طلب شغال» while retire then
  // cancels and resubmits fine. One synchronous owner-token lock,
  // acquired at handler entry; second tap silently ignored. Identity
  // invalidation drops the lock for the new account — the owner token
  // means the old handler's finally can never release a lock the new
  // account took.
  const actionLockRef = useRef<symbol | null>(null);
  function acquireActionLock(): symbol | null {
    if (actionLockRef.current !== null) return null;
    const token = Symbol('commute-action');
    actionLockRef.current = token;
    return token;
  }
  function releaseActionLock(token: symbol) {
    if (actionLockRef.current === token) actionLockRef.current = null;
  }
  // Driver-gate silent refresh (subscription-card #267 / profile #273
  // pattern): the gate used to load once per [role, userId], so a driver
  // whose InstaPay proof was confirmed (or car verified) while this page
  // stayed open stayed locked behind the gate until a manual reload.
  // Seq + in-flight refs dedupe focus/visibility bursts and keep stale
  // loads from committing; seatsTouchedRef stops a silent refresh from
  // resetting seats the driver already picked.
  const driverGateSeqRef = useRef(0);
  const driverGateInFlightRef = useRef(0);
  const driverGateVehicleRef = useRef<DriverVehicle | null>(null);
  const offerSeatsTouchedRef = useRef(false);

  const missingOnboarding = storageChecked && (!campusId || !userId);
  const selectedModeDescription =
    MODE_OPTIONS.find((option) => option.value === mode)?.description ?? '';

  useEffect(() => {
    setCampusId(readHint('fareshare_campus_id'));
    setUserId(readHint('fareshare_user_id'));
    // Preview only when no backend is configured at all. A configured
    // backend whose client failed to initialize (getDb() null) is an
    // outage, not preview: faking trips then would strand the user in
    // a local-only lobby nobody else can see (same gate as #323-#326).
    setPreviewMode(getDb() === null && !isBackendConfigured());

    // Resolve campus + user from the backend when local storage is missing
    // them: fareshare_campus_id used to never be written at all, which made
    // the "complete your profile" banner show for every signed-in student
    // and blocked real submissions.
    void (async () => {
      const db = getDb();
      if (!db) return;

      // Session-strict identity — an expired session must never be
      // resurrected by a stored id. Preview mode keeps its localStorage
      // demo identity because this effect returns early when getDb() is null.
      let resolvedUserId: string | null = null;
      try {
        resolvedUserId = await getLiveSessionUserId();
      } catch {
        resolvedUserId = null;
      }

      if (resolvedUserId) {
        storeHint('fareshare_user_id', resolvedUserId);
        setUserId(resolvedUserId);
      } else {
        setUserId(null);
      }

      if (!readHint('fareshare_campus_id')) {
        try {
          if (resolvedUserId) {
            const prof = await db
              .from('user_profiles')
              .select('campus_id')
              .eq('user_id', resolvedUserId)
              .maybeSingle();
            const campusFromProfile = (
              prof.data as { campus_id?: string | null } | null
            )?.campus_id;
            if (campusFromProfile) {
              storeHint('fareshare_campus_id', campusFromProfile);
              setCampusId(campusFromProfile);
              return;
            }
          }

          const campuses = await db
            .from('campuses')
            .select('id')
            .eq('slug', 'heliopolis-university')
            .limit(1);
          const campusRow = (
            campuses.data as Array<{ id?: string }> | null
          )?.[0];
          if (campusRow?.id) {
            storeHint('fareshare_campus_id', campusRow.id);
            setCampusId(campusRow.id);
          }
        } catch {
          // The banner logic below still covers a genuinely missing campus.
        }
      }
    })();

    let draftCorridorLabel: string | null = null;
    try {
      const rawDraft = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as Partial<CommuteDraft>;

        if (
          draft.mode === 'either' ||
          draft.mode === 'driver_carpool' ||
          draft.mode === 'rider_split'
        ) {
          setMode(draft.mode === 'either' ? 'rider_split' : draft.mode);
        }

        if (typeof draft.destination === 'string') {
          setDestination(draft.destination);
        }

        const restoredCorridor = CORRIDORS.find(
          (corridor) => corridor.label === draft.selectedCorridor,
        );

        if (draft.selectedCorridor === OTHER_DESTINATION) {
          draftCorridorLabel = OTHER_DESTINATION;
          setSelectedCorridor(OTHER_DESTINATION);
          setDestinationPoint(CUSTOM_DESTINATION_POINT);
        } else if (restoredCorridor) {
          draftCorridorLabel = restoredCorridor.label;
          setSelectedCorridor(restoredCorridor.label);
          setDestinationPoint(
            `POINT(${restoredCorridor.lng} ${restoredCorridor.lat})`,
          );
        }

        if (
          typeof draft.seatsNeeded === 'number' &&
          Number.isFinite(draft.seatsNeeded)
        ) {
          setSeatsNeeded(
            Math.min(3, Math.max(1, Math.round(draft.seatsNeeded))),
          );
        }

        if (
          draft.genderPolicy === 'any' ||
          draft.genderPolicy === 'female_only' ||
          draft.genderPolicy === 'male_only'
        ) {
          setGenderPolicy(draft.genderPolicy);
        }

        if (
          typeof draft.maxWaitMinutes === 'number' &&
          Number.isFinite(draft.maxWaitMinutes)
        ) {
          setMaxWaitMinutes(
            Math.min(
              30,
              Math.max(5, Math.round(draft.maxWaitMinutes / 5) * 5),
            ),
          );
        }
      }
    } catch {
      // A malformed or unavailable draft should never block creating a trip.
    } finally {
      try {
        window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // Session storage can be unavailable in restricted browser contexts.
      }
      setStorageChecked(true);
    }

    // Repeat-last-trip / deep-link prefill (#816): a saved draft is
    // the student's own newer editing session, so the prefilled zone
    // never overrides it silently — the draft stays and a notice
    // explains. With no draft zone, the repeat zone prefills the
    // form (editable) with its own notice. Only the zone and meetup
    // point carry over; departure is always now and seats/price are
    // chosen fresh. Draft restoration without a deep link is
    // unchanged.
    const params = new URLSearchParams(window.location.search);
    const prefill = resolveRepeatPrefill({
      draftDestination: draftCorridorLabel,
      destParam: params.get('dest'),
    });
    if (prefill.notice) {
      setRepeatNotice(prefill.notice);
    }
    if (prefill.kind === 'repeat') {
      const paramCorridor = CORRIDORS.find(
        (corridor) => corridor.label === prefill.destination,
      );
      if (paramCorridor) {
        setDestination(paramCorridor.label);
        setSelectedCorridor(paramCorridor.label);
        setDestinationPoint(
          `POINT(${paramCorridor.lng} ${paramCorridor.lat})`,
        );
      }
    }
    // The last trip's meetup point rides along only when the repeat
    // zone actually applied (or already matched the draft zone) —
    // never mixed into a different draft trip.
    if (
      prefill.kind !== 'none' &&
      (prefill.kind === 'repeat' ||
        params.get('dest') === draftCorridorLabel)
    ) {
      const meetupParam = params.get('meetup');
      repeatMeetupIdRef.current = isMeetupPointId(meetupParam)
        ? meetupParam
        : null;
    }
    if (params.get('mode') === 'drive') {
      setMode('driver_carpool');
    }
  }, []);

  // Role gate (Gemini modification prompt, 2026-12-09): driver modes exist
  // only for verified drivers. A deep link (?mode=drive) or a saved draft
  // must never activate them for a regular student or a pending driver.
  // The notice is set when the gate forces the mode back to rider_split —
  // but the role can move on while the tab stays open (an admin approval
  // or rejection lands on focus via useUserRole), so a notice set for an
  // earlier role must be re-checked on every role change, not left stale.
  useEffect(() => {
    if (role === 'loading') {
      return;
    }

    if (role === 'driver_verified') {
      setDriverNotice(null);
      return;
    }

    if (mode !== 'rider_split') {
      setMode('rider_split');
      setDriverNotice(
        role === 'driver_pending' ? DRIVER_PENDING_NOTICE : DRIVER_ONLY_NOTICE,
      );
      return;
    }

    // Mode is already rider_split. The generic notice stays true for every
    // non-verified role, but the pending-review notice is only true while
    // the role is still driver_pending — an approval/rejection that lands
    // on focus must not leave it on screen. The functional updater reads
    // the latest notice, so no driverNotice dependency is needed.
    if (role !== 'driver_pending') {
      setDriverNotice((prev) =>
        prev === DRIVER_PENDING_NOTICE ? DRIVER_ONLY_NOTICE : prev,
      );
    }
  }, [role, mode]);

  // A restored draft can carry a restricted policy for the other gender
  // (saved before sign-in, or an account switch): that chip is not
  // rendered for this profile, so nothing would look selected and the
  // submit would only fail server-side. Reset to 'any' once the loaded
  // profile gender is known not to match the restricted policy.
  useEffect(() => {
    if (role === 'loading' || !profile) {
      return;
    }
    if (
      (genderPolicy === 'female_only' && profile.gender !== 'female') ||
      (genderPolicy === 'male_only' && profile.gender !== 'male')
    ) {
      setGenderPolicy('any');
    }
  }, [role, profile, genderPolicy]);

  function chooseCorridor(corridor: Corridor) {
    setSelectedCorridor(corridor.label);

    // Amazon Location geocoding will replace these fixed approximate corridor points later.
    // PostgREST sends the PostGIS point as WKT: POINT(longitude latitude).
    setDestinationPoint(`POINT(${corridor.lng} ${corridor.lat})`);
  }

  function chooseOtherDestination() {
    setSelectedCorridor(OTHER_DESTINATION);
    // No fixed point for a written destination — matching/display use
    // the written label; students judge by the name itself.
    setDestinationPoint(CUSTOM_DESTINATION_POINT);
  }

  // Written «أخرى» label is public text (home browse shows it to
  // guests): strip phone/email/URL/coordinate shapes before it is
  // stored, same sanitizer as the share invite. A phone-only entry
  // sanitizes to empty and hits the write-an-area validation below.
  const customDestination = sanitizeDestinationLabel(
    destination,
    CUSTOM_DESTINATION_MAX,
  );
  const effectiveDestinationLabel =
    selectedCorridor === OTHER_DESTINATION
      ? customDestination
      : selectedCorridor;

  function saveFormDraft() {
    const draft: CommuteDraft = {
      mode: role === 'driver_verified' ? mode : 'rider_split',
      direction,
      destination,
      destinationPoint,
      selectedCorridor,
      seatsNeeded,
      genderPolicy,
      maxWaitMinutes,
    };

    try {
      window.sessionStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify(draft),
      );
    } catch {
      // Continue to sign-in even if the browser blocks session storage.
    }
  }

  function formatIntentWhen(value: string | null): string | null {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    // Campus departure is a Cairo wall-clock time (see HomeClient).
    return new Intl.DateTimeFormat("ar-EG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Africa/Cairo",
    }).format(date);
  }

  async function loadExistingIntent(ownerId: string): Promise<ExistingIntent | null> {
    try {
      const db = getDb();
      if (!db) return null;
      const { data, error } = await db
        .from("commute_intents")
        .select("id,destination_label,departure_window_start,departure_window_end,expires_at")
        .eq("user_id", ownerId)
        .eq("status", "searching")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      // A read error is NOT "no searching intent": in replace mode
      // (#799) conflating them falsely told the user his old request
      // had changed state and cleared the banner. Throw so the submit
      // catch reports a generic failure (old request untouched); the
      // mount effect below catches and simply shows no banner.
      if (error) throw error;
      if (!data) return null;
      const row = data as ExistingIntent & {
        departure_window_end?: string | null;
        expires_at?: string | null;
      };
      // A legacy searching intent past its window is dead: matches
      // already treats it as expired, but here it rendered as an
      // active request and its row holds the one-searching-intent
      // unique index, blocking any new intent. Expire it (best
      // effort) and show no banner.
      if (
        isIntentExpired(
          { expiresAt: row.expires_at, departureWindowEnd: row.departure_window_end },
          Date.now(),
        )
      ) {
        // Issue #955: the direct client UPDATE to 'expired' was
        // rejected by guard_intent_update and the error was ignored,
        // leaving a zombie searching row blocking new requests. Use
        // the server RPC (server clock decides) and surface failure
        // honestly instead of pretending there is no request.
        const { data: expired, error: expireError } = await db.rpc(
          "expire_my_searching_intent",
          { p_intent_id: row.id },
        );
        if (expireError) throw expireError;
        if (expired === true) return null;
        // Server says still valid (clock skew): show it as active.
        return row;
      }
      return row;
    } catch (caught) {
      // See above: never report a failed read as "no intent".
      throw caught;
    }
  }

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      try {
        const found = await loadExistingIntent(userId);
        if (active) setExistingIntent(found);
      } catch {
        // Mount-time banner load: a failed read just shows no banner;
        // the submit path re-reads and surfaces the failure there.
        if (active) setExistingIntent(null);
      }
    })();
    return () => { active = false; };
  }, [userId]);

  const loadDriverGate = useCallback(
    async (silent = false): Promise<boolean> => {
      if (role !== 'driver_verified' || !userId) return true;
      // Gemini GO-WITH-EDITS: never start (or commit) a silent refresh
      // while a submit/retire action holds the lock, and dedupe
      // focus+visibility bursts behind one in-flight load.
      if (silent && (actionLockRef.current !== null || driverGateInFlightRef.current !== 0)) {
        return true;
      }
      const db = getDb();
      if (!db) {
        // Configured backend whose client failed to initialize is an
        // outage, not "no car / no subscription" (same gate as
        // #329-#332): surface the existing gate load-error card
        // instead of «لسه مفيش عربية على حسابك» + the 200 EGP
        // subscribe prompt on unknown state. Silent refresh keeps
        // the last good gate state; unconfigured preview unchanged.
        if (!silent && isBackendConfigured()) setDriverGateError(true);
        return false;
      }
      const seq = ++driverGateSeqRef.current;
      const epoch = identityEpochRef.current;
      const current = () =>
        seq === driverGateSeqRef.current && epoch === identityEpochRef.current;
      driverGateInFlightRef.current = seq;
      if (!silent) {
        setDriverGateLoading(true);
        setDriverGateError(false);
      }
      try {
        const [vehicleRes, subRes] = await Promise.all([
          db
            .from('vehicles')
            .select(
              'id,make,model,model_year,color,plate_number,max_passenger_seats,verification_status',
            )
            .eq('driver_id', userId)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(1),
          db
            .from('driver_subscriptions')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(8),
        ]);
        if (!current()) return true;
        if (silent && actionLockRef.current !== null) return true;
        if (vehicleRes.error || subRes.error) throw vehicleRes.error ?? subRes.error;
        const car =
          ((vehicleRes.data ?? [])[0] as unknown as DriverVehicle) ?? null;
        const hadVehicle = driverGateVehicleRef.current !== null;
        driverGateVehicleRef.current = car;
        setDriverVehicle(car);
        // Seed seats from the car on the first load, and on a silent
        // load only when a vehicle newly appears and the driver has not
        // picked seats himself — never clobber his edit. But a silent
        // refresh that finds the car's capacity shrunk (edited in
        // another tab; a decrease keeps the car verified) must clamp
        // the stepper down to the live cap: left above it, the form
        // shows more seats than the car holds, the fare preview
        // mislabels it an invalid price, and submit used to publish
        // fewer seats than shown. Clamping only ever lowers, so a
        // deliberately smaller pick is never raised back up.
        if (car && (!silent || (!hadVehicle && !offerSeatsTouchedRef.current))) {
          setOfferSeats(Math.max(1, car.max_passenger_seats || 1));
        } else if (car) {
          setOfferSeats((v) =>
            Math.max(1, Math.min(v, car.max_passenger_seats || 1)),
          );
        }
        // Gate truth, not one picked row: cancel-pending, future
        // renewal proof and confirmed future month each render
        // differently from the plain pay pitch (driverGateSubscription).
        const subRows = (subRes.data ?? []) as unknown as DriverSubscription[];
        const gate = driverGateSubscription(subRows);
        setDriverSub(gate.subscription);
        setDriverGateState(gate.state);
        setDriverGateError(false);
        return true;
      } catch {
        // Silent refresh keeps the last good gate state; the next tick
        // retries. Only the foreground load surfaces the error card.
        if (!silent && current()) setDriverGateError(true);
        return !current();
      } finally {
        if (driverGateInFlightRef.current === seq) {
          driverGateInFlightRef.current = 0;
        }
        if (!silent && current()) setDriverGateLoading(false);
      }
    },
    [role, userId],
  );

  useEffect(() => {
    void loadDriverGate();
  }, [loadDriverGate]);

  // While the gate is blocking (subscription not active, or car missing/
  // unverified), re-check silently: admin confirmation, a payment made
  // in another tab, or a car approval must unlock this page without a
  // manual reload. Polling stops the moment the gate opens.
  const driverGateBlocking =
    role === 'driver_verified' &&
    Boolean(userId) &&
    !previewMode &&
    !driverGateLoading &&
    (!subscriptionIsActive(driverSub) ||
      !driverVehicle ||
      driverVehicle.verification_status !== 'verified');
  // Shared poller (#939): 10s while blocking, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume online.
  usePolling(() => loadDriverGate(true), {
    intervalMs: 10_000,
    enabled: driverGateBlocking,
    refreshOnFocus: true,
  });

  // Cross-tab identity invalidation (earnings/admin pattern): the banner
  // above shows the mount-time account's intent, so a sign-out or account
  // switch in another tab leaves it on screen until reload. Clear it
  // synchronously, then re-resolve the live session user id — the [userId]
  // effect above reloads the live account's intent (or stays hidden when
  // signed out). The form draft is NOT cleared: it lives in sessionStorage
  // (per-tab, never shared) and belongs to this tab's own editing session.
  useAuthIdentityInvalidation(() => {
    identityEpochRef.current += 1;
    setExistingIntent(null);
    setError(null);
    setSubmitting(false);
    setCancellingIntent(false);
    setPublishedReplacementTripId(null);
    actionLockRef.current = null;
    setPriceError(null);
    // The repeat prefill notice/meetup came from the previous
    // account's last trip: drop both so they never render or submit
    // under the next account (the visible zone chip stays as this
    // tab's own editable form choice, like a manual selection).
    setRepeatNotice(null);
    repeatMeetupIdRef.current = null;
    // The driver gate (car + plate, subscription status) is the previous
    // account's too: clear it synchronously so it neither renders for
    // the next account nor feeds handleSubmit's vehicle/subscription
    // checks. The [role, userId] gate effect reloads it for the live
    // driver; signed out / non-driver it stays cleared.
    driverGateSeqRef.current += 1;
    driverGateInFlightRef.current = 0;
    driverGateVehicleRef.current = null;
    offerSeatsTouchedRef.current = false;
    setDriverVehicle(null);
    setDriverSub(null);
    setDriverGateState('inactive');
    setDriverGateError(false);
    setDriverGateLoading(false);
    void (async () => {
      let liveId: string | null = null;
      try {
        liveId = await getLiveSessionUserId();
      } catch {
        liveId = null;
      }
      setUserId(liveId);
    })();
  });

  async function handleSubmit(
    event?: FormEvent<HTMLFormElement>,
    replace?: { intentId: string; ownerId: string },
  ) {
    event?.preventDefault();
    const lockToken = acquireActionLock();
    if (!lockToken) return;
    const epoch = identityEpochRef.current;
    const stale = () => identityEpochRef.current !== epoch;
    setError(null);
    setSubmitting(true);

    const db = getDb();
    const backendConfigured = isBackendConfigured();
    let activeUserId = userId;

    // Declared outside the try so the catch can tell the driver (intent)
    // path from the rider (trips-insert) path when classifying a
    // WRITE_CONFLICT — see the catch below.
    const isDriverOffer = role === 'driver_verified' && mode === 'driver_carpool';
    // Issue #799: the old searching intent is retired only AFTER the
    // replacement trip is published, so every validation/publish failure
    // below leaves it active — say so plainly instead of implying loss.
    const fail = (message: string) =>
      setError(replace ? `${message} طلبك القديم لسه شغال زي ما هو.` : message);
    // Retire the old intent after a successful publish, then land in the
    // lobby. A concurrent match/cancel means it is already gone from
    // searching — that is the wanted end state, so proceed. Only an
    // unconfirmable retirement (session/account trouble) stays on this
    // page, with the banner button retrying retirement alone.
    const finishReplacement = async (tripId: string) => {
      // Reached only after the replacement trip was really published
      // (both rider and driver branches, never preview): confirm it.
      if (!stale()) {
        haptic('publish');
        // Issue #936 slice 2: one confirmation for rider + driver
        // publish; preview paths never reach finishReplacement.
        toast.success('رحلتك اتنشرت');
      }
      if (!replace || !db) {
        if (!stale()) router.push(`/trips/${encodeURIComponent(tripId)}/lobby`);
        return;
      }
      // Gemini Pro review (Taha 2026-12-17): re-check the live session
      // right before retiring — it may have expired/switched during the
      // publish. Keep the published trip id so recovery retries only the
      // retirement and can never publish a second trip.
      const liveId = await getLiveSessionUserId().catch(() => null);
      if (stale()) return;
      if (!liveId || liveId !== replace.ownerId) {
        setPublishedReplacementTripId(tripId);
        setError(
          'رحلتك الجديدة اتنشرت خلاص، بس جلستك انتهت أو الحساب اتغيّر قبل ما نلغي طلبك القديم. سجّل دخول بنفس الحساب ودوس زرار إلغاء الطلب القديم اللي فوق — متعملش رحلة تانية.',
        );
        return;
      }
      let retired = false;
      try {
        const { data, error } = await db
          .from("commute_intents")
          .update({ status: "cancelled" })
          .eq("id", replace.intentId)
          .eq("user_id", replace.ownerId)
          .eq("status", "searching")
          .select("id");
        if (!error && data && data.length > 0) {
          retired = true;
        } else if (!error) {
          const oracle = await db
            .from("commute_intents")
            .select("id,status")
            .eq("id", replace.intentId)
            .maybeSingle();
          const row = oracle.data as { status?: string } | null;
          retired = Boolean(!oracle.error && row && row.status !== "searching");
        }
      } catch {
        retired = false;
      }
      if (stale()) return;
      if (retired) {
        setExistingIntent(null);
        setPublishedReplacementTripId(null);
        router.push(`/trips/${encodeURIComponent(tripId)}/lobby`);
      } else {
        setPublishedReplacementTripId(tripId);
        setError(
          'رحلتك الجديدة اتنشرت خلاص، بس مقدرناش نأكد إلغاء طلبك القديم. دوس زرار إلغاء الطلب القديم اللي فوق عشان نكمّل وندخّلك رحلتك — متعملش رحلة تانية.',
        );
      }
    };
    // undefined = القراءة الحية لم تتم أو فشلت ونرجع لبروفايل التحميل؛
    // null = القراءة نجحت ومفيش صف؛ string = قيمة student_status الحية.
    let liveStudentStatus: string | null | undefined;

    try {
      // Configured-but-init-failed backend: never seed a fake preview
      // trip (rider preview-split / driver preview-offer below) or bounce
      // to /auth as if signed out. Surface the outage and let them retry.
      if (backendConfigured && !db) {
        fail('مفيش اتصال بالسيرفر دلوقتي، فمش هنقدر ننشئ مشوارك. جرّب تاني كمان شوية.');
        return;
      }

      // Validate EVERYTHING first — guests must see Arabic validation
      // errors here, before any draft-save or redirect to /auth.
      if (!selectedCorridor) {
        fail('اختار المنطقة الأول عشان نحدد خط مشوارك.');
        return;
      }
      if (selectedCorridor === OTHER_DESTINATION && !customDestination) {
        fail('اكتب اسم المنطقة اللي رايحها الأول.');
        return;
      }

      // Issue #812: publishing while offline is a connection problem,
      // not a form/account failure. Checked after local validation and
      // before any session read, so the form stays filled and retryable
      // in place once the connection returns. Preview mode (backend not
      // configured) is local-only and unaffected.
      if (backendConfigured && isOffline()) {
        fail(offlineActionMessage('نحفظ مشوارك'));
        return;
      }

      // Taha (2026-12-10): «شيل هتنزل فين بالضبط» — zone only.
      const cleanDestination = effectiveDestinationLabel ?? '';

      // Departure is always now (Taha, 2026-12-10): the "when do you
      // leave" picker was removed, so there is no custom/offset departure
      // state anymore — the dead departure-options const + draft
      // round-trip + custom-start validation went with it.
      const start = new Date();

      if (backendConfigured) {
        // Round 16: the user lives at data.session.user, not data.user —
        // the old read always returned null, so every signed-in submit
        // bounced to /auth instead of creating the intent.
        const sessionUser = await getSessionUser();
        if (stale()) return;
        const sessionUserId = sessionUser?.id ?? null;

        if (!sessionUserId) {
          saveFormDraft();
          router.push('/auth?mode=signin&redirect=/commute/new');
          return;
        }

        activeUserId = sessionUserId;
        setUserId(sessionUserId);
        storeHint('fareshare_user_id', sessionUserId);
      }

      if (replace && activeUserId !== replace.ownerId) {
        // Account switched after the banner rendered: never retire the
        // previous account's intent or publish from its form choices.
        setExistingIntent(null);
        setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
        return;
      }
      const activeIntent =
        activeUserId && (!isDriverOffer || replace)
          ? await loadExistingIntent(activeUserId)
          : null;
      if (stale()) return;
      if (replace && (!activeIntent || activeIntent.id !== replace.intentId)) {
        // Matched/cancelled/replaced in another tab: nothing was retired
        // or published by this click; explain and let them submit afresh.
        setExistingIntent(activeIntent);
        setError(
          activeIntent
            ? 'طلبك الشغال اتغيّر من مكان تاني. راجع الطلب اللي فوق وجرّب تاني.'
            : 'الطلب القديم اتغيّر حالته ومبقاش شغال، ولسه منشرناش حاجة. دوس «أنشئ الرحلة وادخل الجروب» عشان تنشر طلبك الجديد.',
        );
        return;
      }
      if (!replace && activeIntent) {
        setExistingIntent(activeIntent);
        fail('عندك طلب تنقّل شغال بالفعل — كمّل عليه من فوق أو ألغه واعمل طلب جديد.');
        return;
      }

      if (db && (!campusId || !activeUserId)) {
        fail(
          'محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.',
        );
        return;
      }

      // The wait picker («تستنى الناس قد إيه؟» 5–30 د) is the promise:
      // the join window must end when that wait ends, not after a fixed
      // 30 minutes — otherwise a 5-minute trip stays joinable (and blocks
      // its creator) for half an hour, and people join after he left.
      const end = new Date(start.getTime() + maxWaitMinutes * 60 * 1000);

      // Meetup point (#816): a repeat trip reuses the last trip's
      // meetup point, but only after re-validating it is still an
      // active point of this campus — a stale, inactive, or
      // other-campus id falls back to the usual first active point
      // instead of failing the trip. Shared by the rider and driver
      // publish paths below.
      const resolveMeetupPointId = async (): Promise<string | null> => {
        if (!db) return null;
        if (repeatMeetupIdRef.current) {
          const { data, error } = await db
            .from('campus_meetup_points')
            .select('id')
            .eq('id', repeatMeetupIdRef.current)
            .eq('campus_id', campusId)
            .eq('is_active', true)
            .maybeSingle();
          if (!error && data) {
            return (data as { id: string }).id;
          }
        }
        const { data, error } = await db
          .from('campus_meetup_points')
          .select('id')
          .eq('campus_id', campusId)
          .eq('is_active', true)
          .order('name', { ascending: true })
          .order('id', { ascending: true })
          .limit(1);
        if (error) {
          throw error;
        }
        return ((data ?? []) as Array<{ id: string }>)[0]?.id ?? null;
      };

      // Taha's group model (2026-12-10): «إنشاء رحلة» means the person
      // STARTS A GROUP — the trip is created now, the creator lands inside
      // its lobby and waits, and people who tap «دوّر على رحلة» see the
      // trip in the browse list and join it. Riders no longer detour
      // through a commute intent + /matches. Verified drivers offering a
      // carpool keep the intent flow below (it collects vehicle + price
      // on /matches, which this form does not).
      if (!isDriverOffer) {
        // حالة التوثيق ممكن تتغيّر والفورم مفتوحة، فاقرأها تاني لحظة الإرسال.
        if (db && activeUserId) {
          try {
            const { data, error } = await db
              .from('user_profiles')
              .select('student_status')
              .eq('user_id', activeUserId)
              .maybeSingle();
            if (!error) {
              liveStudentStatus = (data as { student_status?: string | null } | null)?.student_status ?? null;
            }
          } catch {
            // Live read failed — fall back to the mount-time profile below.
          }
        }

        if (stale()) return;
        const effectiveStatus = liveStudentStatus !== undefined ? liveStudentStatus : (profile?.student_status ?? null);
        if (effectiveStatus === 'suspended') {
          // A suspended student cannot lift the suspension by re-uploading
          // (guard_profile_update excludes 'suspended' from the convertible
          // sources, and /profile offers no re-upload form for it) — so the
          // verification copy below would name a remedy that does not exist.
          fail('حسابك موقوف حاليًا، فمش هتقدر تنشئ مشاوير دلوقتي.');
          return;
        }
        if (effectiveStatus !== null && effectiveStatus !== 'verified') {
          fail('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
          return;
        }

        const tripLabel = effectiveDestinationLabel ?? cleanDestination;
        const hostSeats = Math.min(Math.max(seatsNeeded, 1), 3);
        const boardingPin = generateBoardingPin();

        if (!db) {
          const previewTripId = `preview-split-${Date.now()}`;
          window.localStorage.setItem(
            'fareshare_preview_trip',
            JSON.stringify({
              id: previewTripId,
              campus_id: campusId ?? 'preview-campus',
              creator_id: activeUserId ?? 'preview-user',
              trip_mode: 'rider_split',
              vehicle_id: null,
              meetup_point_id: 'preview-meetup',
              destination_label: tripLabel,
              destination_point: destinationPoint,
              departure_window_start: start.toISOString(),
              departure_window_end: end.toISOString(),
              max_wait_minutes: maxWaitMinutes,
              total_seats: 4,
              seats_available: 4 - hostSeats,
              gender_policy: genderPolicy,
              price_per_seat_egp: null,
              estimated_total_fare_egp: null,
              actual_total_fare_egp: null,
              status: 'matching',
            }),
          );
          router.push(`/trips/${encodeURIComponent(previewTripId)}/lobby`);
          return;
        }

        const meetupPointId = await resolveMeetupPointId();

        if (!meetupPointId) {
          fail('لسه مفيش نقطة مقابلة متاحة لجامعتك. جرّب كمان شوية.');
          return;
        }
        // Last check before the write: a cross-tab switch during the
        // reads above must not insert a trip for the previous account
        // under the new session (RLS would deny it, but the error would
        // graft onto the new account's form).
        if (stale()) return;

        const { data: tripData, error: tripError } = await db
          .from('trips')
          .insert({
            campus_id: campusId,
            creator_id: activeUserId,
            trip_mode: 'rider_split',
            vehicle_id: null,
            meetup_point_id: meetupPointId,
            destination_label: tripLabel,
            destination_point: destinationPoint,
            departure_window_start: start.toISOString(),
            departure_window_end: end.toISOString(),
            max_wait_minutes: maxWaitMinutes,
            total_seats: 4,
            seats_available: 4 - hostSeats,
            gender_policy: genderPolicy,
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

        const { error: participantError } = await db
          .from('trip_participants')
          .insert({
            trip_id: createdTrip.id,
            user_id: activeUserId,
            role: 'split_host',
            status: 'confirmed',
            seats_reserved: hostSeats,
            dropoff_label: cleanDestination,
          });

        if (participantError) {
          // trips_host_on_insert trigger (20261217101500) already created
          // the host/driver row atomically; a duplicate here is success.
          if (/duplicate|unique|conflict/i.test(String(participantError.message ?? "")) || participantError.code === "23505" || participantError.code === "WRITE_CONFLICT") {
            // fall through to lobby
          } else {
          // Never leave an orphaned trip behind when the host row fails.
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

        await finishReplacement(createdTrip.id);
        return;
      }

      // Driver publish, in one step (Taha 2026-12-15): no detour through
      // a commute intent + /matches. Validate car + subscription + seats
      // + price here, insert the driver_carpool trip, land in its lobby.
      // The DB guard re-checks verified vehicle + active subscription
      // (verified_vehicle_required / driver_subscription_required).
      const price = parseSeatPrice(offerPrice);
      if (price === null) {
        setPriceError('اكتب سعر الكرسي بالجنيه، وبحد أقصى رقمين بعد العلامة العشرية — ده اللي كل راكب هيدفعه كاش.');
        fail('اكتب سعر الكرسي الأول عشان ننشر الرحلة.');
        return;
      }
      if (price <= 0) {
        setPriceError('اكتب سعر كرسي أكبر من صفر بالجنيه — ده اللي كل راكب هيدفعه كاش.');
        fail('اكتب سعر الكرسي الأول عشان ننشر الرحلة.');
        return;
      }
      if (price > SEAT_PRICE_MAX_EGP) {
        setPriceError('سعر الكرسي لازم يكون ٥٠٠٠ جنيه أو أقل.');
        fail('سعر الكرسي لازم يكون ٥٠٠٠ جنيه أو أقل.');
        return;
      }
      setPriceError(null);

      let liveDriverStatus: string | null | undefined;
      if (db && activeUserId) {
        try {
          const { data, error } = await db
            .from('user_profiles')
            .select('student_status,driver_status')
            .eq('user_id', activeUserId)
            .maybeSingle();
          if (!error) {
            const row = data as {
              student_status?: string | null;
              driver_status?: string | null;
            } | null;
            liveDriverStatus = row?.driver_status ?? null;
            liveStudentStatus = row?.student_status ?? null;
          }
        } catch {
          // Live read failed — fall back to the mount-time role below.
        }
      }

      if (stale()) return;
      // Student status first (matches driver-offer gate order): the
      // trips insert policy also requires a verified student, so a
      // driver whose student status flipped while the form sat open
      // (ID re-upload, suspension) would otherwise hit an RLS refusal
      // the catch misreports as an active-trip conflict. Messages
      // mirror the rider branch above; a null status (no profile row)
      // falls through to the no-profile driver gate below.
      const effectiveStudentStatus =
        liveStudentStatus !== undefined
          ? liveStudentStatus
          : (profile?.student_status ?? null);
      if (effectiveStudentStatus === 'suspended') {
        fail('حسابك موقوف حاليًا، فمش هتقدر تنشئ مشاوير دلوقتي.');
        return;
      }
      if (
        effectiveStudentStatus !== null &&
        effectiveStudentStatus !== 'verified'
      ) {
        fail('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
        return;
      }
      const driverGate = classifyLiveDriverStatus(liveDriverStatus);
      if (driverGate === 'pending') {
        fail(
          'طلبك كسائق لسه قيد المراجعة — هتقدر تنشر رحلات أول ما يتوافق عليه.',
        );
        return;
      }
      if (driverGate === 'blocked') {
        fail(
          'حساب السائق بتاعك موقوف أو مرفوض حاليًا، فمش هينفع تنشر رحلة كسائق دلوقتي.',
        );
        return;
      }
      if (driverGate === 'not-driver') {
        fail(
          'وضع السائق للسائقين الموثّقين بس. لو عندك عربية، سجّل كسائق من صفحة عربيتي.',
        );
        return;
      }
      if (driverGate === 'no-profile') {
        fail(
          'محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.',
        );
        return;
      }

      if (db && !driverVehicle) {
        fail('لسه مفيش عربية على حسابك. سجّل عربيتك ووثّقها الأول من صفحة عربيتي.');
        return;
      }
      if (db && driverVehicle && driverVehicle.verification_status !== 'verified') {
        // Only a pending car is "قيد المراجعة": a rejected or inactive
        // car will not unlock by waiting (vehicles page statuses:
        // verified / rejected / inactive / pending).
        fail(
          driverVehicle.verification_status === 'rejected'
            ? 'توثيق عربيتك مرفوض، فمش هتقدر تنشر رحلات بيها — راجع سبب الرفض وحدّث مستنداتها من صفحة عربيتي.'
            : driverVehicle.verification_status === 'inactive'
              ? 'عربيتك غير نشطة حاليًا، فمش هتقدر تنشر رحلات بيها — فعّلها من صفحة عربيتي الأول.'
              : 'عربيتك لسه قيد المراجعة — أول ما تتوثّق هتقدر تنشر رحلات بيها.',
        );
        return;
      }
      if (db && !subscriptionIsActive(driverSub)) {
        fail(
          driverGateState === 'proof_pending'
            ? 'إثبات دفع الاشتراك بيتراجع دلوقتي — أول ما يتأكد هتقدر تنشر رحلاتك.'
            : driverGateState === 'cancel_requested'
              ? 'طلب إلغاء اشتراكك قيد المراجعة — مش هتقدر تنشر رحلات جديدة لحد ما الاسترداد يخلص.'
              : driverGateState === 'future_proof_pending'
                ? 'إثبات تجديد الشهر الجاي بيتراجع — اشتراك الشهر الحالي لسه مش شغال.'
                : driverGateState === 'future_active'
                  ? 'اشتراك الشهر الجاي مدفوع ومتأكد، بس الشهر الحالي لسه مش مدفوع — ادفعه من صفحة الاشتراك، وبعد ما الإدارة تأكد إثبات الدفع هتقدر تنشر.'
                  : subscriptionHasExpired(driverSub)
                    ? 'اشتراكك خلص، فالنشر واقف دلوقتي. جدّده بـ ٢٠٠ جنيه من صفحة الاشتراك وارفع الإيصال، وأول ما الإدارة تأكد الاستلام هتقدر تنشر — مفيش تجديد تلقائي ولا نسبة.'
                    : 'اشتراكك الشهري مش شغال. فعّله بـ ٢٠٠ جنيه من صفحة الاشتراك وبعدين انشر رحلتك — الأجرة كلها ليك من غير نسبة.',
        );
        return;
      }

      // Never silently publish fewer seats than the stepper shows
      // (matches driver-offer errors explicitly): the gate-load clamp
      // keeps offerSeats within the live cap, so this only fires if
      // the state is somehow above it — name the range and let the
      // driver step down himself.
      if (
        driverVehicle &&
        offerSeats > driverVehicle.max_passenger_seats
      ) {
        fail(
          `عدد المقاعد لازم يكون من ١ لـ ${numFmt.format(driverVehicle.max_passenger_seats)}.`,
        );
        return;
      }
      const seats = offerSeats;
      const boardingPin = generateBoardingPin();

      if (!db) {
        const previewTripId = `preview-offer-${Date.now()}`;
        window.localStorage.setItem(
          'fareshare_preview_trip',
          JSON.stringify({
            id: previewTripId,
            campus_id: campusId ?? 'preview-campus',
            creator_id: activeUserId ?? 'preview-user',
            trip_mode: 'driver_carpool',
            vehicle_id: driverVehicle?.id ?? 'preview-vehicle',
            meetup_point_id: 'preview-meetup',
            destination_label: effectiveDestinationLabel,
            destination_point: destinationPoint,
            departure_window_start: start.toISOString(),
            departure_window_end: end.toISOString(),
            max_wait_minutes: maxWaitMinutes,
            total_seats: seats,
            seats_available: seats,
            gender_policy: genderPolicy,
            price_per_seat_egp: price,
            estimated_total_fare_egp: null,
            actual_total_fare_egp: null,
            status: 'matching',
          }),
        );
        router.push(`/trips/${encodeURIComponent(previewTripId)}/lobby`);
        return;
      }

      const meetupPointId = await resolveMeetupPointId();
      if (!meetupPointId) {
        fail('لسه مفيش نقطة مقابلة متاحة لجامعتك. جرّب كمان شوية.');
        return;
      }
      if (stale()) return;

      const { data: tripData, error: tripError } = await db
        .from('trips')
        .insert({
          campus_id: campusId,
          creator_id: activeUserId,
          trip_mode: 'driver_carpool',
          vehicle_id: driverVehicle?.id,
          meetup_point_id: meetupPointId,
          destination_label: effectiveDestinationLabel,
          destination_point: destinationPoint,
          departure_window_start: start.toISOString(),
          departure_window_end: end.toISOString(),
          max_wait_minutes: maxWaitMinutes,
          total_seats: seats,
          seats_available: seats,
          gender_policy: genderPolicy,
          price_per_seat_egp: price,
          estimated_total_fare_egp: null,
          actual_total_fare_egp: null,
          status: 'matching',
          // share_token omitted: server-generated (guard_trip_write + column DEFAULT).
          boarding_pin: boardingPin,
        })
        .select('id')
        .single();
      if (tripError) throw tripError;
      const createdTrip = tripData as { id: string } | null;
      if (!createdTrip?.id) throw new Error('Missing trip id');

      const { error: driverParticipantError } = await db
        .from('trip_participants')
        .insert({
          trip_id: createdTrip.id,
          user_id: activeUserId,
          role: 'driver',
          status: 'confirmed',
          seats_reserved: 1,
          dropoff_label: effectiveDestinationLabel,
        });
      if (driverParticipantError) {
          // trips_host_on_insert trigger (20261217101500) already created
          // the host/driver row atomically; a duplicate here is success.
          if (/duplicate|unique|conflict/i.test(String(driverParticipantError.message ?? "")) || driverParticipantError.code === "23505" || driverParticipantError.code === "WRITE_CONFLICT") {
            // fall through to lobby
          } else {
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

      await finishReplacement(createdTrip.id);
      return;
    } catch (caughtError: unknown) {
      if (stale()) return;
      const code = (caughtError as { code?: unknown } | null)?.code;
      // The Data API surfaces the unique-index violation as WRITE_CONFLICT
      // (no SQLSTATE), and the thrown value is the raw client error object,
      // not an Error instance — so read code + message off the object
      // directly (same pattern as profile/vehicles).
      const message = String(
        (caughtError as { message?: unknown } | null)?.message ?? "",
      ).toLowerCase();
      const isConflict =
        code === "23505" ||
        code === "WRITE_CONFLICT" ||
        /duplicate|unique|conflict/i.test(message);
      if (/driver_subscription_required/i.test(message)) {
        fail('اشتراكك الشهري مش شغال. فعّله بـ ٢٠٠ جنيه من صفحة الاشتراك وبعدين انشر رحلتك.');
      } else if (/driver_price_required/i.test(message)) {
        fail('اكتب سعر كرسي أكبر من صفر بالجنيه — ده اللي كل راكب هيدفعه كاش.');
      } else if (/seats_exceed_vehicle_capacity/i.test(message)) {
        fail('عدد الكراسي أكبر من سعة عربيتك الحالية — حدّث الصفحة واختار عدد كراسي على قد العربية.');
      } else if (/verified_driver_required/i.test(message)) {
        fail('حسابك كسائق مش موثّق حاليًا، فمش هتقدر تنشر رحلة — راجع حالة توثيق السائق من صفحة عربيتي.');
      } else if (/verified_vehicle_required/i.test(message)) {
        fail('عربيتك مش موثّقة حاليًا، فمش هتقدر تنشر رحلات بيها — راجع حالة توثيقها من صفحة عربيتي.');
      } else if (/trip_creation_rate_limited/i.test(message)) {
        fail('وصلت للحد الأقصى لإنشاء الرحلات: ١٠ رحلات في الساعة — استنى لما تعدي ساعة من أول رحلة فيهم وبعدين جرب تاني.');
      } else if (/intent_creation_rate_limited/i.test(message)) {
        fail('وصلت للحد الأقصى لإنشاء الطلبات: ١٠ طلبات في الساعة — استنى لما تعدي ساعة من أول طلب فيهم وبعدين جرب تاني.');
      } else if (/gender policy does not match/i.test(message)) {
        fail('مينفعش تعمل رحلة مقيدة لنوع غير نوعك — اختار «أي حد» أو نوعك إنت.');
      } else if (/already have an active trip/i.test(message)) {
        fail('عندك رحلة شغالة دلوقتي — اخرج من الجروب الحالي الأول عشان تقدر تعمل رحلة جديدة.');
      } else if (isConflict && isDriverOffer) {
        fail('عندك رحلة شغالة دلوقتي — اخرج من الجروب الحالي الأول عشان تقدر تنشر رحلة جديدة.');
      } else if (isConflict) {
        // تعارض الراكب هنا RLS مش duplicate (مفيش intent يتكرر في المسار ده
        // ولا unique قابل للوصول على trips): صنّفه بالحالة الحية اللي اتقريت
        // لحظة الإرسال، ولو قراءتها فشلت استخدم لقطة التحميل.
        if (liveStudentStatus === undefined) {
          if (profile) {
            fail('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
          } else {
            fail('محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.');
          }
        } else if (liveStudentStatus === null) {
          fail('محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.');
        } else if (liveStudentStatus === 'verified') {
          // التوثيق الحي سليم؛ يبقى انتهاء الجلسة أو تبديل الحساب لحظة الحفظ.
          fail('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
        } else if (liveStudentStatus === 'suspended') {
          // التعليق مالوش علاج بإعادة رفع مستند التوثيق.
          fail('حصلت مشكلة وإحنا بنحفظ مشوارك. جرّب تاني كده.');
        } else {
          // pending_review أو unverified أو rejected: المستخدم غير موثّق حاليًا.
          fail('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
        }
      } else {
        fail('حصلت مشكلة وإحنا بنحفظ مشوارك. جرّب تاني كده.');
      }
    } finally {
      releaseActionLock(lockToken);
      if (!stale()) setSubmitting(false);
    }
  }

  async function retireAndResubmit() {
    if (!userId) return;
    if (!existingIntent) {
      // Gemini Pro review: replacement already published but the banner
      // intent vanished (cross-tab) — go straight to the published trip
      // instead of silently doing nothing / risking a second publish.
      if (publishedReplacementTripId) {
        const tripId = publishedReplacementTripId;
        setPublishedReplacementTripId(null);
        router.push(`/trips/${encodeURIComponent(tripId)}/lobby`);
      }
      return;
    }
    // Issue #799: never cancel first. A normal replacement goes through
    // handleSubmit, which validates everything, publishes the new trip,
    // and only then retires this intent — a rejected replacement leaves
    // the searching request active.
    if (!publishedReplacementTripId) {
      await handleSubmit(undefined, {
        intentId: existingIntent.id,
        ownerId: userId,
      });
      return;
    }
    // Recovery path: the replacement is already published; retry ONLY
    // retiring the old intent (live-session checked), then enter it.
    const db = getDb();
    if (!db) return;
    // Issue #812: offline here used to read as a dead session below.
    if (isOffline()) {
      setError(
        'رحلتك الجديدة منشورة، بس مفيش نت دلوقتي فمش هنقدر نأكد إلغاء الطلب القديم. أول ما النت يرجع دوس الزرار تاني.',
      );
      return;
    }
    const lockToken = acquireActionLock();
    if (!lockToken) return;
    const epoch = identityEpochRef.current;
    const stale = () => identityEpochRef.current !== epoch;
    setCancellingIntent(true);
    setError(null);
    try {
      const liveId = await getLiveSessionUserId().catch(() => null);
      if (stale()) return;
      if (liveId !== userId) {
        setExistingIntent(null);
        setPublishedReplacementTripId(null);
        saveFormDraft();
        setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
        return;
      }
      const { data, error: cancelError } = await db
        .from("commute_intents")
        .update({ status: "cancelled" })
        .eq("id", existingIntent.id)
        .eq("user_id", userId)
        .eq("status", "searching")
        .select("id");
      if (stale()) return;
      if (cancelError) throw cancelError;
      if (!data || data.length === 0) {
        const oracle = await db
          .from("commute_intents")
          .select("id,status")
          .eq("id", existingIntent.id)
          .maybeSingle();
        if (stale()) return;
        const row = oracle.data as { status?: string } | null;
        if (!row || row.status === "searching") {
          setError(
            'رحلتك الجديدة منشورة، بس لسه مقدرناش نأكد إلغاء الطلب القديم. جرّب الزرار تاني كمان شوية.',
          );
          return;
        }
        // Already matched/cancelled elsewhere: no longer searching.
      }
      const tripId = publishedReplacementTripId;
      setExistingIntent(null);
      setPublishedReplacementTripId(null);
      router.push(`/trips/${encodeURIComponent(tripId)}/lobby`);
    } catch {
      if (!stale()) {
        setError(
          'رحلتك الجديدة منشورة، بس لسه مقدرناش نأكد إلغاء الطلب القديم. جرّب الزرار تاني كمان شوية.',
        );
      }
    } finally {
      releaseActionLock(lockToken);
      if (!stale()) setCancellingIntent(false);
    }
  }

  const driverFormLocked =
    role === 'driver_verified' &&
    mode === 'driver_carpool' &&
    !previewMode &&
    (driverGateLoading ||
      driverGateError ||
      !driverVehicle ||
      driverVehicle.verification_status !== 'verified' ||
      !subscriptionIsActive(driverSub));

  return (
    <main dir="rtl" lang="ar" aria-labelledby="commute-new-heading" className="min-h-full bg-[var(--fs-bg)] px-4 pb-28 pt-6 text-[14px] leading-relaxed text-[var(--fs-text)]">
      <div className="mx-auto w-full max-w-[430px]">
        <div className="mb-6 px-1">
          <span className="fs-eyebrow">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            من الجامعة للبيت
          </span>
          <h1 id="commute-new-heading" className="mt-3 text-[26px] font-bold leading-[1.35]">
            {role === 'driver_verified' && mode === 'driver_carpool'
              ? 'انشر رحلتك بعربيتك'
              : 'مشوار جديد'}
          </h1>
          <p className="mt-1.5 text-[14px] leading-[1.65] text-[var(--fs-text-muted)]">
            {role === 'driver_verified' && mode === 'driver_carpool'
              ? 'انشر رحلتك بعربيتك واكسب كاش — ١٠٠٪ ليك، من غير أي نسبة. منطقتك وكراسيك وسعرك في صفحة واحدة، ورحلتك بتظهر للي بيدوّروا على مشوار على خطك حسب اختيارك لمين يركب معاك.'
              : 'اختار منطقتك وتفاصيل الجروب، وهنفتح لك جروب على خطك تستنى فيه زمايلك.'}
          </p>
        </div>

        {previewMode && (
          <div role="status" className="fs-card mb-3 rounded-[20px] border border-dashed p-4 text-sm leading-6 text-[var(--fs-text)]">
            <p className="font-bold">وضع تجريبي — مفيش رحلة حقيقية هتتنشئ</p>
            <p className="mt-1">
              اللي هتعمله هنا بيتحفظ على جهازك بس للتجربة: الرحلة مش هتظهر
              لزمايلك، ومحدش هيقدر ينضم ليها، ومفيش نشر حقيقي هيحصل.
            </p>
          </div>
        )}

        {!previewMode && role === 'guest' && (
          <div role="status" className="fs-card mb-3 rounded-[20px] p-4 text-sm leading-6 text-[var(--fs-text)]">
            <p>
              تقدر تختار تفاصيل مشوارك دلوقتي، بس إنشاء الرحلة محتاج تسجيل
              دخول الأول — اختياراتك هتفضل محفوظة في التبويب ده وترجع لها
              بعد ما تسجّل دخولك.
            </p>
          </div>
        )}

        {driverNotice && (
          <div role="status" className="fs-card mb-3 rounded-[20px] p-4 text-sm leading-6 text-[var(--fs-brand-text)]">
            <p>{driverNotice}</p>
            <Link
              href="/driver/vehicles"
              className="tap mt-1 inline-flex min-h-[44px] items-center font-semibold text-[var(--fs-brand-text)] underline underline-offset-4"
            >
              {driverNotice === DRIVER_PENDING_NOTICE
                ? 'شوف حالة طلبك كسائق من هنا'
                : 'سجّل كسائق من هنا'}
            </Link>
          </div>
        )}

        {repeatNotice && (
          <div role="status" className="fs-pop-in fs-card mb-3 rounded-[20px] p-4 text-sm leading-6 text-[var(--fs-text)]">
            <p>{repeatNotice}</p>
          </div>
        )}

        {!missingOnboarding &&
        profile &&
        profile.student_status !== 'verified' ? (
          <div role="status" className="fs-pop-in fs-card mb-3 rounded-[20px] p-4 text-sm leading-6 text-[var(--fs-text)]">
            <p>
              {profile.student_status === 'pending_review'
                ? 'كارنيهك لسه بيتراجع — أول ما يتوافق عليه هتقدر تعمل رحلة أو تنضم لجروبات.'
                : profile.student_status === 'suspended'
                  ? 'حسابك موقوف حاليًا، فمش هتقدر تنشئ مشاوير دلوقتي.'
                  : profile.student_status === 'rejected'
                    ? 'توثيق الطالب اترفض — شوف سبب الرفض وارفع كارنيه أوضح من ملفك الشخصي، وأول ما يتوافق عليه هتقدر تعمل رحلة أو تنضم لجروبات.'
                    : 'ارفع كارنيه الجامعة من ملفك الشخصي عشان تتوثق وتقدر تعمل رحلة أو تنضم لجروبات.'}
            </p>
            <Link
              href="/profile"
              className="tap mt-1 inline-flex min-h-[44px] items-center font-semibold text-[var(--fs-brand-text)] underline underline-offset-4"
            >
              افتح ملفك الشخصي
            </Link>
          </div>
        ) : null}

        {missingOnboarding && role !== 'guest' && !previewMode && (
          <div role="status" className="mb-3 rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4 text-sm leading-6 text-[var(--fs-text)]">
            <p>لسه محتاجين نكمّل بيانات حسابك الجامعي قبل ما تبدأ مشوار حقيقي.</p>
            <Link
              href="/onboarding"
              className="tap mt-1 inline-flex min-h-[44px] items-center font-semibold text-[var(--fs-brand-text)] underline underline-offset-4"
            >
              كمّل التعريف من هنا
            </Link>
          </div>
        )}

        {existingIntent && (
          <div role="status" className="fs-pop-in fs-card mb-3 rounded-[20px] p-4 text-sm leading-6 text-[var(--fs-brand-text)]">
            <p className="font-bold">عندك طلب تنقّل شغال بالفعل</p>
            <p className="mt-1">
              {existingIntent.destination_label}
              {formatIntentWhen(existingIntent.departure_window_start)
                ? ` — ${formatIntentWhen(existingIntent.departure_window_start)}`
                : ''}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href={`/matches?intent=${encodeURIComponent(existingIntent.id)}`}
                className="tap inline-flex h-[52px] items-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
              >
                كمّل على طلبك الحالي
              </Link>
              <button
                type="button"
                onClick={() => void retireAndResubmit()}
                disabled={cancellingIntent || submitting}
                aria-busy={cancellingIntent || undefined}
                className="tap inline-flex h-[52px] items-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 font-bold text-[var(--fs-text)] transition active:scale-[0.985] disabled:opacity-60"
              >
                {cancellingIntent
                  ? 'بنلغي الطلب القديم…'
                  : publishedReplacementTripId
                    ? 'ألغي الطلب القديم وادخل رحلتك'
                    : 'ألغي الطلب القديم وكمّل بالطلب الجديد'}
              </button>
            </div>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-6"
        >
          {role === 'driver_verified' ? (
            <section aria-label="اختيار نوع المشوار" className="fs-pop-in">
              <div
                className="fs-segmented grid-cols-2 !gap-1 !rounded-2xl !bg-[var(--fs-surface-2)] !p-1"
                role="group"
                aria-label="نوع المشوار"
              >
                {MODE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setMode(option.value)}
                    aria-pressed={mode === option.value}
                    className="fs-segmented-btn !min-h-[48px] !rounded-xl !text-[14px]"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p aria-live="polite" className="mt-3 px-1 text-sm leading-6 text-[var(--fs-text-muted)]">
                {selectedModeDescription}
              </p>
            </section>
          ) : null}

          {role === 'driver_verified' && mode === 'driver_carpool' ? (
            <section
              className="fs-pop-in fs-card space-y-4 rounded-[20px] p-5"
              aria-label="بيانات رحلتك كسائق"
            >
              {/* One car + subscription state, up front — never a surprise
                  error after filling the form. */}
              {driverGateLoading ? (
                <div role="status" className="space-y-3">
                  <span className="sr-only">بنجهّز عربيتك واشتراكك…</span>
                  <div className="fs-skeleton h-[68px] w-full rounded-[20px]" />
                  <div className="fs-skeleton h-[52px] w-full rounded-[20px]" />
                </div>
              ) : driverGateError ? (
                <div role="alert" className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-danger)]">
                  معرفناش نحمّل عربيتك واشتراكك دلوقتي. حدّث الصفحة وجرّب تاني.
                </div>
              ) : (
                <>
                  {driverVehicle ? (
                    <>
                    <div className="flex items-center gap-3 rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4">
                      <span className="fs-icon-tile border border-[var(--fs-border-subtle)] !bg-[var(--fs-surface-1)]">
                        <Car className="h-6 w-6" strokeWidth={2.2} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-bold leading-snug" title={`${driverVehicle.make} ${driverVehicle.model}`}>
                          {driverVehicle.make} {driverVehicle.model}
                          {driverVehicle.color ? ` • ${driverVehicle.color}` : ''}
                        </span>
                        <span className="mt-0.5 block text-[12px] font-medium text-[var(--fs-text-muted)]">
                          العربية اللي هتنشر بيها •{' '}
                          <span dir="ltr" className="tabular-nums">{driverVehicle.plate_number}</span>
                        </span>
                      </span>
                      {driverVehicle.verification_status === 'verified' ? (
                        <span className="fs-trust-chip fs-trust-chip-verified shrink-0">
                          <BadgeCheck className="h-4 w-4" aria-hidden="true" /> موثّقة
                        </span>
                      ) : (
                        <span className="fs-trust-chip fs-trust-chip-brand shrink-0">
                          {driverVehicle.verification_status === 'rejected'
                            ? 'مرفوضة'
                            : driverVehicle.verification_status === 'inactive'
                              ? 'غير نشطة'
                              : 'قيد المراجعة'}
                        </span>
                      )}
                    </div>
                    {/* Only a pending car unlocks by waiting: rejected/
                        inactive read «قيد المراجعة» forever with the
                        form+CTA locked and no remedy (Gemini 2026-12-17
                        copy; «صفحة عربيتي» per one-car rule). */}
                    {driverVehicle.verification_status !== 'verified' ? (
                      <div className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4">
                        <p className="text-sm leading-6 text-[var(--fs-text-muted)]">
                          {driverVehicle.verification_status === 'rejected'
                            ? 'العربية مرفوضة دلوقتي وده بيمنع نشر رحلات السواق. راجع سبب الرفض وعدّل البيانات من صفحة عربيتي.'
                            : driverVehicle.verification_status === 'inactive'
                              ? 'العربية غير نشطة حالياً ومش متاحة لنشر الرحلات. فعّلها أو راجع حالتها من صفحة عربيتي.'
                              : 'العربية قيد المراجعة دلوقتي، وهتقدر تنشر الرحلة أول ما تتوثق.'}
                        </p>
                        {driverVehicle.verification_status === 'rejected' ||
                        driverVehicle.verification_status === 'inactive' ? (
                          <Link href="/driver/vehicles" className="tap mt-3 inline-flex h-[52px] items-center rounded-2xl bg-[image:var(--fs-brand-grad)] shadow-[var(--fs-shadow-btn)] px-5 py-2.5 text-sm font-bold text-[var(--fs-on-brand)]">
                            {driverVehicle.verification_status === 'rejected'
                              ? 'راجع سبب الرفض من صفحة عربيتي'
                              : 'فعّلها من صفحة عربيتي'}
                          </Link>
                        ) : null}
                      </div>
                    ) : null}
                    </>
                  ) : (
                    <div className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4">
                      <p className="font-bold">لسه مفيش عربية على حسابك</p>
                      <p className="mt-1 text-sm leading-6 text-[var(--fs-text-muted)]">
                        سجّل عربيتك وارفع رخصتها، وبعد ما الإدارة توثّقها
                        هتقدر تنشر رحلاتك من هنا.
                      </p>
                      <Link href="/driver/vehicles" className="tap mt-3 inline-flex h-[52px] items-center rounded-2xl bg-[image:var(--fs-brand-grad)] shadow-[var(--fs-shadow-btn)] px-5 py-2.5 text-sm font-bold text-[var(--fs-on-brand)]">
                        سجّل عربيتك
                      </Link>
                    </div>
                  )}

                  {subscriptionIsActive(driverSub) ? (
                    <p className="flex items-center gap-2 rounded-2xl border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-4 py-3 text-[12px] font-semibold text-[var(--fs-success-text)]">
                      <ShieldCheck className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      اشتراكك شغال — ١٠٠٪ ليك، من غير أي نسبة، والأجرة كاش لما توصّلهم.
                    </p>
                  ) : (driverVehicle?.verification_status !== 'verified' ||
                      profile?.student_status !== 'verified') &&
                    driverGateState === 'inactive' ? null : (
                    // No pay pitch before the car is verified: payment
                    // is gated on publishability, so pitching here
                    // dead-ends at the subscription card. Paid-state
                    // cards (proof/cancel/future) stay visible.
                    <div className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4">
                      <p className="flex items-center gap-2 font-bold">
                        <Wallet className="h-5 w-5 text-[var(--fs-brand-text)]" aria-hidden="true" />
                        {driverGateState === 'proof_pending'
                          ? 'إثبات دفع الاشتراك بيتراجع'
                          : driverGateState === 'cancel_requested'
                            ? 'طلب إلغاء اشتراكك قيد المراجعة'
                            : driverGateState === 'future_proof_pending'
                              ? 'إثبات تجديد الشهر الجاي بيتراجع'
                              : driverGateState === 'future_active'
                                ? 'اشتراك الشهر الجاي مدفوع ومتأكد'
                                : subscriptionHasExpired(driverSub)
                                  ? 'اشتراكك خلص — جدّده عشان تنشر رحلاتك'
                                  : 'فعّل اشتراكك عشان تنشر رحلاتك'}
                      </p>
                      <p className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
                        {driverGateState === 'proof_pending'
                          ? 'أول ما الإدارة تأكد الدفع — وبشرط عربيتك تكون موثّقة — هتقدر تنشر رحلتك من هنا.'
                          : driverGateState === 'cancel_requested'
                            ? 'الإلغاء اتسجّل، والباقي بيترجع يدويًا على إنستاباي فممكن ياخد وقت. مش هتقدر تنشر رحلات جديدة من لحظة الطلب، والاشتراك من جديد بيفتح بعد ما الاسترداد يخلص.'
                            : driverGateState === 'future_proof_pending'
                              ? 'ده تجديد للشهر الجاي، واشتراك الشهر الحالي لسه مش شغال — فمش هتقدر تنشر دلوقتي.'
                              : driverGateState === 'future_active'
                                ? 'هيشتغل لوحده من أول الشهر الجاي. الشهر الحالي لسه مش مدفوع، فمش هتقدر تنشر لحد ما يبدأ — أو ادفع الشهر الحالي دلوقتي، وبعد ما الإدارة تأكد إثبات الدفع هتقدر تنشر.'
                                : subscriptionHasExpired(driverSub)
                                  ? 'اشتراك الشهر اللي فات خلص ومفيش تجديد تلقائي، فالنشر واقف لحد ما تجدّد. جدّد بـ٢٠٠ جنيه إنستاباي وارفع الإيصال من صفحة الاشتراك، وأول ما الإدارة تأكد الاستلام هيرجع النشر يشتغل — من غير أي نسبة، والأجرة كلها ليك كاش.'
                                  : '٢٠٠ جنيه/شهر بس، انشر رحلات بعربيتك واكسب كاش. ١٠٠٪ ليك — من غير أي نسبة، والأجرة بتاخدها كاش من الركاب لما توصّلهم. وتقدر تطلب الإلغاء وتسترد باقي الشهر بالتناسب يدويًا على إنستاباي بعد مراجعة الطلب، فالاسترداد مش فوري.'}
                      </p>
                      <Link href="/driver/subscription" className="tap mt-3 inline-flex h-[52px] items-center rounded-2xl bg-[image:var(--fs-brand-grad)] shadow-[var(--fs-shadow-btn)] px-5 py-2.5 text-sm font-bold text-[var(--fs-on-brand)]">
                        {driverGateState === 'future_active'
                          ? 'ادفع اشتراك الشهر الحالي'
                          : driverGateState !== 'inactive'
                            ? 'شوف حالة الاشتراك'
                            : 'اشترك بـ ٢٠٠ جنيه في الشهر'}
                      </Link>
                    </div>
                  )}
                </>
              )}

              {!driverFormLocked ? (
                <div className="space-y-4">
              <div>
                <span className="fs-field-label" id="driver-zone-label">
                  رايح فين من الجامعة؟
                </span>
                <div className="grid grid-cols-2 gap-2.5" role="group" aria-labelledby="driver-zone-label" aria-describedby="driver-zone-hint">
                  {CORRIDORS.map((corridor) => (
                    <button
                      key={corridor.label}
                      type="button"
                      aria-pressed={selectedCorridor === corridor.label}
                      onClick={() => chooseCorridor(corridor)}
                      className="fs-choice-chip tap !h-[52px] !justify-start !rounded-2xl !px-3 text-start aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                    >
                      <MapPin className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      <span className="min-w-0 leading-[1.25] line-clamp-2">{corridor.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-pressed={selectedCorridor === OTHER_DESTINATION}
                    onClick={chooseOtherDestination}
                    className="fs-choice-chip tap !h-[52px] !justify-start !rounded-2xl !px-3 text-start col-span-2 aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                  >
                    <MapPin className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    <span className="min-w-0 leading-[1.25]">أخرى — مكان تاني</span>
                  </button>
                </div>
                {selectedCorridor === OTHER_DESTINATION ? (
                  <input
                    type="text"
                    value={destination}
                    onChange={(event) =>
                      // Cap by code points (50), leaving IME
                      // composition alone; composition end caps it.
                      setDestination(
                        (event.nativeEvent as InputEvent).isComposing
                          ? event.target.value
                          : capCodePoints(
                              event.target.value,
                              CUSTOM_DESTINATION_MAX,
                            ),
                      )
                    }
                    onCompositionEnd={(event) =>
                      setDestination(
                        capCodePoints(
                          event.currentTarget.value,
                          CUSTOM_DESTINATION_MAX,
                        ),
                      )
                    }
                    required
                    aria-label="اكتب اسم المنطقة اللي رايحها"
                    placeholder="اكتب اسم المنطقة… زي شبرا، حلوان، الجيزة"
                    className="fs-input tap mt-2.5"
                  />
                ) : null}
                <p id="driver-zone-hint" className="fs-field-hint mt-2">الاختيار بالمنطقة بس: نقطة المنطقة تقريبية عشان المطابقة، ومكان النزول بالضبط بتتفقوا عليه في شات الجروب.</p>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span>
                  <span id="offer-seats-label" className="block text-[16px] font-bold">كراسي فاضية للركاب</span>
                  <span className="mt-0.5 block text-[12px] font-medium text-[var(--fs-text-muted)]">
                    {driverVehicle
                      ? `عربيتك تشيل لحد ${driverVehicle.max_passenger_seats === 1 ? 'راكب واحد' : driverVehicle.max_passenger_seats === 2 ? 'راكبين' : `${numFmt.format(driverVehicle.max_passenger_seats)} ${driverVehicle.max_passenger_seats <= 10 ? 'ركاب' : 'راكب'}`}`
                      : 'اختار عدد الكراسي اللي هتعرضها'}
                  </span>
                </span>
                <span className="flex items-center gap-2.5" role="group" aria-labelledby="offer-seats-label">
                  <button
                    type="button"
                    aria-label="قلّل كرسي"
                    aria-describedby="offer-seats-value"
                    disabled={offerSeats <= 1}
                    onClick={() => { offerSeatsTouchedRef.current = true; setOfferSeats((v) => Math.max(1, v - 1)); }}
                    className="fs-stepper-btn tap !rounded-full"
                  >
                    <Minus className="h-5 w-5" aria-hidden="true" />
                  </button>
                  <span id="offer-seats-value" className="min-w-[64px] text-center text-[16px] font-bold tabular-nums" aria-live="polite">
                    {offerSeats === 1 ? 'كرسي' : offerSeats === 2 ? 'كرسيين' : `${numFmt.format(offerSeats)} ${offerSeats <= 10 ? 'كراسي' : 'كرسي'}`}
                  </span>
                  <button
                    type="button"
                    aria-label="زوّد كرسي"
                    aria-describedby="offer-seats-value"
                    disabled={offerSeats >= (driverVehicle?.max_passenger_seats ?? 6)}
                    onClick={() => {
                      offerSeatsTouchedRef.current = true;
                      setOfferSeats((v) =>
                        Math.min(driverVehicle?.max_passenger_seats ?? 6, v + 1),
                      );
                    }}
                    className="fs-stepper-btn tap !rounded-full"
                  >
                    <Plus className="h-5 w-5" aria-hidden="true" />
                  </button>
                </span>
              </div>

              <div>
                <label htmlFor="seat-price" className="fs-field-label">
                  سعر الكرسي الواحد
                </label>
                <p id="seat-price-hint" className="fs-field-hint">لحد ٥٠٠٠ جنيه، وبحد أقصى رقمين بعد العلامة العشرية — وكل راكب يدفع كاش لما توصّله.</p>
                <div className="relative">
                  {/* Text + inputMode, not type="number": number inputs sanitize
                      Arabic-Indic digits (٤٠) to empty before onChange sees them.
                      Same pattern as the meetup PIN; range checked in JS above. */}
                  <input
                    id="seat-price"
                    inputMode="decimal"
                    autoComplete="off"
                    dir="ltr"
                    value={offerPrice}
                    aria-invalid={priceError ? true : undefined}
                    aria-describedby={priceError ? 'seat-price-hint seat-price-error' : 'seat-price-hint'}
                    onChange={(event) => {
                      setOfferPrice(normalizeDigits(event.target.value));
                      setPriceError(null);
                    }}
                    placeholder="40"
                    className="fs-field !h-12 !min-h-12 !rounded-xl !border-[var(--fs-border-subtle)] !bg-[var(--fs-surface-2)] !ps-24 text-center !text-[20px] !font-bold tabular-nums"
                  />
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-4 flex items-center text-[12px] font-medium text-[var(--fs-text-muted)]">
                    جنيه / راكب
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label="أسعار سريعة لسعر الكرسي">
                  {[25, 35, 40, 50].map((quick) => (
                    <button
                      key={quick}
                      type="button"
                      aria-pressed={offerPrice === String(quick)}
                      aria-label={`سعر الكرسي ${numFmt.format(quick)} جنيه`}
                      onClick={() => {
                        setOfferPrice(String(quick));
                        setPriceError(null);
                      }}
                      className="fs-choice-chip tap !min-h-[44px] !rounded-full !px-4 tabular-nums aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                    >
                      <span style={{ fontFamily: 'system-ui, sans-serif' }}>{numFmt.format(quick)}</span> ج
                    </button>
                  ))}
                </div>
                {priceError ? (
                  <p id="seat-price-error" role="alert" className="fs-field-error">
                    {priceError}
                  </p>
                ) : null}
                <div className="mt-4 flex items-center justify-between gap-3 rounded-[20px] border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] p-4" style={offerPrice.trim() === '' ? { borderStyle: 'dashed' } : undefined} aria-live="polite">
                  <span className="text-[16px] font-bold leading-6">
                    اللي هتاخده كاش لو الكراسي اتملت
                    <span className="mt-0.5 block text-[12px] font-medium leading-5 text-[var(--fs-text-muted)]">
                      ١٠٠٪ ليك كاش — ٠٪ عمولة، من غير أي نسبة بتتخصم، والفلوس من الركاب لما توصّلهم — وده قبل مصاريفك واشتراكك الشهري
                    </span>
                    {(() => {
                      // Seats × price breakdown for the same total shown
                      // beside it (#997): only when submit would accept
                      // these inputs, so the math never previews a fare
                      // the publish button then rejects.
                      const total = previewFareTotal(
                        offerSeats,
                        offerPrice,
                        driverVehicle?.max_passenger_seats ?? 6,
                      );
                      const price = parseSeatPrice(offerPrice);
                      if (total === null || price === null) return null;
                      return (
                        <span className="mt-1 block text-[12px] font-bold leading-5 tabular-nums text-[var(--fs-accent-text)]">
                          {numFmt.format(offerSeats)}{' '}
                          {offerSeats === 1 ? 'كرسي' : offerSeats === 2 ? 'كرسيين' : 'كراسي'} ×{' '}
                          {moneyFmt.format(price)} جنيه = {moneyFmt.format(total)} جنيه كاش كلها ليك
                        </span>
                      );
                    })()}
                  </span>
                  <span
                    dir="ltr"
                    className={`shrink-0 font-bold leading-none tabular-nums ${offerPrice.trim() === '' ? 'text-[var(--fs-text-muted)]' : 'text-[var(--fs-accent-text)]'} ${
                      offerPrice.trim() === '' ? 'text-[14px]' : 'text-[20px]'
                    }`}
                  >
                    {(() => {
                      // Same acceptance as submit (price >0 and
                      // <=5000, seats within the car cap): a 0 or
                      // 99999 price must not preview a total the
                      // publish button then rejects. Before the car
                      // loads the stepper cap is the 6-seat form max.
                      const total = previewFareTotal(
                        offerSeats,
                        offerPrice,
                        driverVehicle?.max_passenger_seats ?? 6,
                      );
                      return total !== null
                        ? `${moneyFmt.format(total)} جنيه كاش`
                        : offerPrice.trim() === ''
                          ? 'اختار سعر الكرسي'
                          : 'سعر الكرسي مش صحيح';
                    })()}
                  </span>
                </div>
              </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {!driverFormLocked ? (
          <section className="fs-pop-in fs-card space-y-4 rounded-[20px] p-5" aria-labelledby="group-details-title">
            <h2 id="group-details-title" className="flex items-center gap-2 text-[20px] font-bold leading-[1.4]">
              <Users className="h-5 w-5 text-[var(--fs-text-muted)]" aria-hidden="true" />
              {role === 'driver_verified' && mode === 'driver_carpool'
                ? 'مين يركب معاك وتستنى قد إيه؟'
                : 'تفاصيل الجروب'}
            </h2>

            {!(role === 'driver_verified' && mode === 'driver_carpool') ? (
              <div>
                <span className="fs-field-label" id="zone-label">
                  رايح فين من الجامعة؟
                </span>
                <div className="grid grid-cols-2 gap-2.5" role="group" aria-labelledby="zone-label" aria-describedby="zone-hint">
                  {CORRIDORS.map((corridor) => (
                    <button
                      key={corridor.label}
                      type="button"
                      aria-pressed={selectedCorridor === corridor.label}
                      onClick={() => chooseCorridor(corridor)}
                      className="fs-choice-chip tap !h-[52px] !justify-start !rounded-2xl !px-3 text-start aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                    >
                      <MapPin className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      <span className="min-w-0 leading-[1.25] line-clamp-2">{corridor.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-pressed={selectedCorridor === OTHER_DESTINATION}
                    onClick={chooseOtherDestination}
                    className="fs-choice-chip tap !h-[52px] !justify-start !rounded-2xl !px-3 text-start col-span-2 aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                  >
                    <MapPin className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    <span className="min-w-0 leading-[1.25]">أخرى — مكان تاني</span>
                  </button>
                </div>
                {selectedCorridor === OTHER_DESTINATION ? (
                  <input
                    type="text"
                    value={destination}
                    onChange={(event) =>
                      // Cap by code points (50), leaving IME
                      // composition alone; composition end caps it.
                      setDestination(
                        (event.nativeEvent as InputEvent).isComposing
                          ? event.target.value
                          : capCodePoints(
                              event.target.value,
                              CUSTOM_DESTINATION_MAX,
                            ),
                      )
                    }
                    onCompositionEnd={(event) =>
                      setDestination(
                        capCodePoints(
                          event.currentTarget.value,
                          CUSTOM_DESTINATION_MAX,
                        ),
                      )
                    }
                    required
                    aria-label="اكتب اسم المنطقة اللي رايحها"
                    placeholder="اكتب اسم المنطقة… زي شبرا، حلوان، الجيزة"
                    className="fs-input tap mt-2.5"
                  />
                ) : null}
                <p id="zone-hint" className="fs-field-hint mt-2">الاختيار بالمنطقة بس: نقطة المنطقة تقريبية عشان المطابقة، ومكان النزول بالضبط بتتفقوا عليه في شات الجروب.</p>
              </div>
            ) : null}

            {!(role === 'driver_verified' && mode === 'driver_carpool') ? (
              <div>
                <span className="fs-field-label" id="seats-label">
                  محتاج كام مكان ليك وللي معاك؟
                </span>
                <div className="fs-segmented grid-cols-3 !gap-[3px] !rounded-2xl !bg-[var(--fs-surface-2)] !p-[3px]" role="group" aria-labelledby="seats-label" aria-describedby="seats-hint">
                  {[
                    { value: 1, label: 'مكان واحد' },
                    { value: 2, label: 'مكانين' },
                    { value: 3, label: '٣ أماكن' },
                  ].map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={seatsNeeded === option.value}
                      onClick={() => setSeatsNeeded(option.value)}
                      className="fs-segmented-btn tap !min-h-[40px] !rounded-xl !px-2 !py-1.5 !text-[13.5px]"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <p id="seats-hint" className="fs-field-hint">الجروب كله ٤ أماكن بالكتير، والأماكن اللي تختارها ليك وللي معاك بتتحسب منهم — والباقي هو اللي هيظهر فاضي لزمايلك.</p>
              </div>
            ) : null}

            <div>
              <span className="fs-field-label" id="gender-label">
                {role === 'driver_verified' && mode === 'driver_carpool'
                  ? 'الركاب مين؟'
                  : 'الجروب لمين؟'}
              </span>
              <div className="flex gap-2" role="group" aria-labelledby="gender-label" aria-describedby="gender-hint">
                <button
                  type="button"
                  aria-pressed={genderPolicy === 'any'}
                  onClick={() => setGenderPolicy('any')}
                  className="fs-choice-chip tap !min-h-[44px] min-w-0 !rounded-full flex-1 truncate aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                >
                  أي حد
                </button>
                {profile?.gender === 'female' ? (
                  <button
                    type="button"
                    aria-pressed={genderPolicy === 'female_only'}
                    onClick={() => setGenderPolicy('female_only')}
                    className="fs-choice-chip tap !min-h-[44px] min-w-0 !rounded-full flex-1 truncate aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                  >
                    بنات بس
                  </button>
                ) : null}
                {profile?.gender === 'male' ? (
                  <button
                    type="button"
                    aria-pressed={genderPolicy === 'male_only'}
                    onClick={() => setGenderPolicy('male_only')}
                    className="fs-choice-chip tap !min-h-[44px] min-w-0 !rounded-full flex-1 truncate aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)] aria-pressed:!border-[var(--fs-brand)] aria-pressed:!text-[var(--fs-text)]"
                  >
                    ولاد بس
                  </button>
                ) : null}
              </div>
              <p id="gender-hint" className="fs-field-hint">
                {profile?.gender === 'female'
                  ? '«بنات بس» يعني البنات الموثّقات بس اللي يقدروا ينضموا لو في مكان، واللي نوعها مش متسجّل في حسابها مش هتقدر تنضم. «أي حد» يعني أي طالب موثّق يقدر ينضم لو في مكان.'
                  : profile?.gender === 'male'
                    ? '«ولاد بس» يعني الولاد الموثّقين بس اللي يقدروا ينضموا للرحلة لو في مكان، واللي نوعه مش متسجّل في حسابه مش هيقدر ينضم. «أي حد» يعني أي طالب موثّق يقدر ينضم لو في مكان.'
                    : role !== 'loading' && profile
                      ? 'خيار الرحلة المقيدة («بنات بس» أو «ولاد بس») بيظهر بس لو النوع متسجّل في حسابك، لأن الرحلة المقيدة لازم تكون على نوع صاحبها — فالمتاح دلوقتي «أي حد»، وأي طالب موثّق يقدر ينضم لو في مكان.'
                      : '«أي حد» يعني مفيش تحديد للنوع — أي طالب موثّق يقدر ينضم لو في مكان.'}
              </p>
            </div>

            <div>
              <span className="fs-field-label" id="wait-label">
                <span className="inline-flex items-center gap-1.5">
                  <Clock3 className="h-4 w-4 text-[var(--fs-brand-text)]" aria-hidden="true" />
                  هتتحرك دلوقتي — تستنى الناس قد إيه؟
                </span>
              </span>
              <div className="fs-segmented grid-cols-5 !gap-[3px] !rounded-2xl !bg-[var(--fs-surface-2)] !p-[3px]" role="group" aria-labelledby="wait-label" aria-describedby="wait-hint">
                {[5, 10, 15, 20, 30].map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    aria-pressed={maxWaitMinutes === minutes}
                    aria-label={`استنى ${numFmt.format(minutes)} ${minutes <= 10 ? 'دقائق' : 'دقيقة'}`}
                    onClick={() => setMaxWaitMinutes(minutes)}
                    className="fs-segmented-btn tap !min-h-[40px] !rounded-xl !px-1 !py-1.5 !text-[13.5px] tabular-nums"
                  >
                    <span style={{ fontFamily: 'system-ui, sans-serif' }}>{numFmt.format(minutes)}</span> د
                  </button>
                ))}
              </div>
              <p id="wait-hint" className="fs-field-hint">
                الانضمام بيفتح دلوقتي وبيقفل بعد مدة الانتظار اللي تختارها أو لما الأماكن تخلص أو لو الرحلة اتقفلت قبل كده — مفيش ميعاد تحرك بعدين يتحجز من هنا. ونقطة التجمع في الجامعة بتتحدد تلقائيًا وبتظهر في الجروب بعد الإنشاء، وصاحب الرحلة يقدر يغيّرها من هناك طول ما الانضمام مفتوح أو الرحلة مقفولة على أعضائها.
              </p>
            </div>
          </section>
          ) : null}

          {error && (
            <div
              role="alert"
              className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-danger)]"
            >
              {error}
            </div>
          )}

          {/* Gemini driver batch: publish CTA is a normal in-flow button at
              the end of the form — never sticky/floating over destinations. */}
          <div className={driverFormLocked ? "hidden" : undefined}>
            <button
              type="submit"
              disabled={submitting || cancellingIntent}
              aria-busy={submitting || undefined}
              className="tap block h-[52px] w-full rounded-2xl bg-[image:var(--fs-brand-grad)] px-5 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:cursor-wait disabled:opacity-60"
            >
            {submitting
              ? role === 'driver_verified' && mode === 'driver_carpool'
                ? 'بننشر رحلتك في البحث…'
                : 'ثواني ونفتح الجروب…'
              : role === 'driver_verified' && mode === 'driver_carpool'
                ? !previewMode &&
                    profile &&
                    profile.student_status !== 'verified'
                  ? profile.student_status === 'suspended'
                    ? 'حسابك موقوف — مش هتقدر تنشئ رحلة دلوقتي'
                    : 'توثيق الطالب لازم يخلص الأول عشان تنشئ رحلة'
                  : !previewMode && !driverGateLoading && !driverVehicle
                  ? 'سجّل عربيتك الأول عشان تنشر'
                  : !previewMode &&
                      !driverGateLoading &&
                      driverVehicle?.verification_status !== 'verified'
                    ? driverVehicle?.verification_status === 'rejected'
                      ? 'توثيق عربيتك مرفوض — راجعه من صفحة عربيتي'
                      : driverVehicle?.verification_status === 'inactive'
                        ? 'عربيتك غير نشطة — فعّلها من صفحة عربيتي'
                        : 'عربيتك قيد المراجعة — النشر هيفتح بعد التوثيق'
                    : !previewMode &&
                        !driverGateLoading &&
                        !subscriptionIsActive(driverSub)
                      ? driverGateState === 'proof_pending'
                        ? 'إثبات الاشتراك بيتراجع — النشر هيفتح بعد التأكيد'
                        : driverGateState === 'cancel_requested'
                          ? 'طلب الإلغاء قيد المراجعة — النشر مقفول'
                          : driverGateState === 'future_proof_pending'
                            ? 'إثبات تجديد الشهر الجاي بيتراجع'
                            : driverGateState === 'future_active'
                              ? 'الشهر الجاي مدفوع — ادفع الشهر الحالي عشان تنشر'
                              : 'فعّل اشتراكك بـ ٢٠٠ جنيه عشان تنشر'
                      : previewMode
                        ? 'جرّب نشر رحلة تجريبية'
                        : 'انشر الرحلة وادخل اللوبي'
                : previewMode
                  ? 'جرّب إنشاء رحلة تجريبية'
                  : role === 'guest'
                    ? 'سجّل دخول عشان تنشئ الرحلة'
                    : missingOnboarding
                      ? 'كمّل التعريف الأول عشان تنشئ الرحلة'
                      : profile && profile.student_status !== 'verified'
                        ? profile.student_status === 'suspended'
                          ? 'حسابك موقوف — مش هتقدر تنشئ رحلة دلوقتي'
                          : 'توثيق الطالب لازم يخلص الأول عشان تنشئ رحلة'
                        : 'أنشئ الرحلة وادخل الجروب'}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

// Keyed by the URL identity (mode + dest + meetup): same-route client
// navigation between /commute/new variants reuses the component
// instance, and the inner page reads those params only on mount —
// so a verified driver on plain /commute/new tapping the header
// create link (?mode=drive, visible on this page itself) kept the
// rider_split form under a drive URL, and back/forward between
// repeat-prefill variants kept a stale destination/meetup. Explicit
// navigation to a different variant remounts fresh, exactly like a
// full load of that URL; interactions on the same URL never touch
// the params, so in-progress edits are unaffected. Same stale-state
// class as the trip-pages (#1470), matches (#1476), auth (#1478)
// and safety remounts.
function NewCommuteKeyed() {
  const searchParams = useSearchParams();
  const modeKey = searchParams.get('mode') === 'drive' ? 'drive' : '';
  const destKey = searchParams.get('dest') ?? '';
  const meetupKey = searchParams.get('meetup') ?? '';
  return (
    <NewCommutePageInner key={`${modeKey}|${destKey}|${meetupKey}`} />
  );
}

export default function NewCommutePage() {
  return (
    <Suspense fallback={<CommuteNewLoading />}>
      <NewCommuteKeyed />
    </Suspense>
  );
}

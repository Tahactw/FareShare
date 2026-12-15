'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Car, ChevronDown, Users } from 'lucide-react';
import { getDb, getLiveSessionUserId, getSessionUser, isBackendConfigured } from '@/lib/backend';
import { useAuthIdentityInvalidation } from '@/lib/useAuthIdentityInvalidation';
import { useUserRole } from '@/lib/useUserRole';
import {
  subscriptionIsActive,
  type DriverSubscription,
} from '@/lib/driver-subscription';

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

// The two driver-gate notices (role-gate effect below). They are constants
// so the effect can tell which notice is on screen when the role moves on
// while the tab stays open.
const DRIVER_PENDING_NOTICE =
  'طلبك كسائق لسه قيد المراجعة — هتقدر تعرض رحلات أول ما يتوافق عليه.';
const DRIVER_ONLY_NOTICE =
  'وضع السائق للسائقين الموثّقين بس. لو عندك عربية، سجّل كسائق من ملفك الشخصي.';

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
    label: 'أسوق وأكسب (سائق)',
    description: 'هتعرض الأماكن الفاضية في عربيتك بسعر المقعد اللي تحدده، والفلوس كلها ليك — ما بناخدش نسبة.',
  },
  {
    value: 'rider_split',
    label: 'أركب وأقسّم (راكب)',
    description: 'هتركب مع سوّاق على خطك وتقسّم معاه تكلفة المشوار.',
  },
];

function randomShareToken() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `share-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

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

export default function NewCommutePage() {
  const router = useRouter();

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
  const [existingIntent, setExistingIntent] = useState<ExistingIntent | null>(null);
  const [cancellingIntent, setCancellingIntent] = useState(false);
  // null = not checked yet / check failed (DB guard is the backstop);
  // true/false = latest subscription row is/isn't active.
  const [subscriptionActive, setSubscriptionActive] = useState<boolean | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);

  const isGoingToCampus = false; // trips always start at the university
  const missingOnboarding = storageChecked && (!campusId || !userId);
  const selectedModeDescription =
    MODE_OPTIONS.find((option) => option.value === mode)?.description ?? '';

  useEffect(() => {
    setCampusId(window.localStorage.getItem('fareshare_campus_id'));
    setUserId(window.localStorage.getItem('fareshare_user_id'));
    setPreviewMode(getDb() === null);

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
        window.localStorage.setItem('fareshare_user_id', resolvedUserId);
        setUserId(resolvedUserId);
      } else {
        setUserId(null);
      }

      if (!window.localStorage.getItem('fareshare_campus_id')) {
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
              window.localStorage.setItem(
                'fareshare_campus_id',
                campusFromProfile,
              );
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
            window.localStorage.setItem('fareshare_campus_id', campusRow.id);
            setCampusId(campusRow.id);
          }
        } catch {
          // The banner logic below still covers a genuinely missing campus.
        }
      }
    })();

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

        if (restoredCorridor) {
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

    // Deep links from the home page (destination chips, drive CTA) win over the draft.
    const params = new URLSearchParams(window.location.search);
    const destParam = params.get('dest');
    const paramCorridor = destParam
      ? CORRIDORS.find((corridor) => corridor.label === destParam)
      : undefined;
    if (paramCorridor) {
      setDestination(paramCorridor.label);
      setSelectedCorridor(paramCorridor.label);
      setDestinationPoint(`POINT(${paramCorridor.lng} ${paramCorridor.lat})`);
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

  function chooseCorridor(corridor: Corridor) {
    setSelectedCorridor(corridor.label);

    // Amazon Location geocoding will replace these fixed approximate corridor points later.
    // PostgREST sends the PostGIS point as WKT: POINT(longitude latitude).
    setDestinationPoint(`POINT(${corridor.lng} ${corridor.lat})`);
  }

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
    return new Intl.DateTimeFormat("ar-EG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  }

  async function loadExistingIntent(ownerId: string): Promise<ExistingIntent | null> {
    try {
      const db = getDb();
      if (!db) return null;
      const { data, error } = await db
        .from("commute_intents")
        .select("id,destination_label,departure_window_start")
        .eq("user_id", ownerId)
        .eq("status", "searching")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error || !data) return null;
      return data as ExistingIntent;
    } catch {
      return null;
    }
  }

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      const found = await loadExistingIntent(userId);
      if (active) setExistingIntent(found);
    })();
    return () => { active = false; };
  }, [userId]);

  // Subscription gate (Taha, 2026-12-15): a verified driver without an
  // active monthly subscription cannot publish a driver trip — the DB
  // guard raises driver_subscription_required at publish time. Surface
  // it HERE, before the driver fills the whole form, with the way to fix
  // it. A failed read leaves subscriptionActive null (no banner, submit
  // re-checks live and the DB guard still backstops).
  useEffect(() => {
    if (role !== 'driver_verified' || !userId) return;
    const db = getDb();
    if (!db) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await db
          .from('driver_subscriptions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1);
        if (!active || error) return;
        const latest = ((data ?? []) as DriverSubscription[])[0] ?? null;
        setSubscriptionActive(subscriptionIsActive(latest));
      } catch {
        // Keep null — the submit-time check + DB guard cover it.
      }
    })();
    return () => { active = false; };
  }, [role, userId]);

  // The submit button is fixed at the bottom, so a validation error can
  // render off-screen above it. Bring it into view (instantly when the
  // user prefers reduced motion).
  useEffect(() => {
    if (!error) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    errorRef.current?.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'center',
    });
  }, [error]);

  // Cross-tab identity invalidation (earnings/admin pattern): the banner
  // above shows the mount-time account's intent, so a sign-out or account
  // switch in another tab leaves it on screen until reload. Clear it
  // synchronously, then re-resolve the live session user id — the [userId]
  // effect above reloads the live account's intent (or stays hidden when
  // signed out). The form draft is NOT cleared: it lives in sessionStorage
  // (per-tab, never shared) and belongs to this tab's own editing session.
  useAuthIdentityInvalidation(() => {
    setExistingIntent(null);
    setError(null);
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

  async function handleSubmit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setError(null);
    setSubmitting(true);

    const db = getDb();
    const backendConfigured = isBackendConfigured();
    let activeUserId = userId;

    // Declared outside the try so the catch can tell the driver (intent)
    // path from the rider (trips-insert) path when classifying a
    // WRITE_CONFLICT — see the catch below.
    const isDriverOffer = role === 'driver_verified' && mode === 'driver_carpool';
    // undefined = القراءة الحية لم تتم أو فشلت ونرجع لبروفايل التحميل؛
    // null = القراءة نجحت ومفيش صف؛ string = قيمة student_status الحية.
    let liveStudentStatus: string | null | undefined;

    try {
      // Validate EVERYTHING first — guests must see Arabic validation
      // errors here, before any draft-save or redirect to /auth.
      if (!selectedCorridor) {
        setError('اختار المنطقة الأول عشان نحدد خط مشوارك.');
        return;
      }

      // Taha (2026-12-10): «شيل هتنزل فين بالضبط» — zone only.
      const cleanDestination = selectedCorridor ?? '';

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
        const sessionUserId = sessionUser?.id ?? null;

        if (!sessionUserId) {
          saveFormDraft();
          router.push('/auth?mode=signin&redirect=/commute/new');
          return;
        }

        activeUserId = sessionUserId;
        setUserId(sessionUserId);
        window.localStorage.setItem('fareshare_user_id', sessionUserId);
      }

      const activeIntent = activeUserId ? await loadExistingIntent(activeUserId) : null;
      if (activeIntent) {
        setExistingIntent(activeIntent);
        setError('عندك طلب تنقّل شغال بالفعل — كمّل عليه من فوق أو ألغه واعمل طلب جديد.');
        return;
      }

      if (db && (!campusId || !activeUserId)) {
        setError(
          'محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.',
        );
        return;
      }

      const end = new Date(start.getTime() + 30 * 60 * 1000);
      const expiresAt = new Date(end.getTime() + 2 * 60 * 60 * 1000);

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

        const effectiveStatus = liveStudentStatus !== undefined ? liveStudentStatus : (profile?.student_status ?? null);
        if (effectiveStatus === 'suspended') {
          // A suspended student cannot lift the suspension by re-uploading
          // (guard_profile_update excludes 'suspended' from the convertible
          // sources, and /profile offers no re-upload form for it) — so the
          // verification copy below would name a remedy that does not exist.
          setError('حسابك موقوف حاليًا، فمش هتقدر تنشئ مشاوير دلوقتي.');
          return;
        }
        if (effectiveStatus !== null && effectiveStatus !== 'verified') {
          setError('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
          return;
        }

        const tripLabel = selectedCorridor ?? cleanDestination;
        const hostSeats = Math.min(Math.max(seatsNeeded, 1), 3);
        const boardingPin = String(Math.floor(1000 + Math.random() * 9000));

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
              boarding_pin: boardingPin,
              share_token: 'preview-share-token',
            }),
          );
          router.push(`/trips/${encodeURIComponent(previewTripId)}/lobby`);
          return;
        }

        const { data: pointData, error: pointError } = await db
          .from('campus_meetup_points')
          .select('id')
          .eq('campus_id', campusId)
          .eq('is_active', true)
          .order('name', { ascending: true })
          .limit(1);

        if (pointError) {
          throw pointError;
        }

        const meetupPoint =
          ((pointData ?? []) as Array<{ id: string }>)[0] ?? null;

        if (!meetupPoint) {
          setError('لسه مفيش نقطة مقابلة متاحة لجامعتك. جرّب كمان شوية.');
          return;
        }

        const { data: tripData, error: tripError } = await db
          .from('trips')
          .insert({
            campus_id: campusId,
            creator_id: activeUserId,
            trip_mode: 'rider_split',
            vehicle_id: null,
            meetup_point_id: meetupPoint.id,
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
          // Never leave an orphaned trip behind when the host row fails.
          const { data, error } = await db
            .from('trips')
            .delete()
            .eq('id', createdTrip.id)
            .select('id');
          if (error || !data || data.length === 0) {
            console.warn(
              `Orphan trip cleanup did not delete trip ${createdTrip.id}`,
            );
          }
          throw participantError;
        }

        router.push(`/trips/${encodeURIComponent(createdTrip.id)}/lobby`);
        return;
      }

      const originLabel = isGoingToCampus ? selectedCorridor : 'الجامعة';
      const finalDestinationLabel = isGoingToCampus
        ? 'الجامعة'
        : selectedCorridor;

      // The current intent payload has no direction column, so the complete
      // route is encoded in destination_label without adding any DB fields.
      const encodedDestinationLabel = `${finalDestinationLabel} (من ${originLabel})`;

      // حالة السائق ممكن تتغيّر والفورم مفتوحة (إيقاف/رفض من الأدمن)، والـrole
      // بتاع التحميل مبيتحدّثش غير على focus — فاقرأ driver_status حيّة لحظة
      // الإرسال قبل ما نبعت الـintent، وإلا الـtrigger بيحوّلها بصمت لـrider_split.
      // undefined = القراءة الحية لم تتم أو فشلت ونرجع لدور التحميل.
      let liveDriverStatus: string | null | undefined;
      if (db && activeUserId) {
        try {
          const { data, error } = await db
            .from('user_profiles')
            .select('driver_status')
            .eq('user_id', activeUserId)
            .maybeSingle();
          if (!error) {
            liveDriverStatus =
              (data as { driver_status?: string | null } | null)
                ?.driver_status ?? null;
          }
        } catch {
          // Live read failed — fall back to the mount-time role below.
        }
      }

      const driverGate = classifyLiveDriverStatus(liveDriverStatus);
      if (driverGate === 'pending') {
        setError(
          'طلبك كسائق لسه قيد المراجعة — هتقدر تعرض رحلات أول ما يتوافق عليه.',
        );
        return;
      }
      if (driverGate === 'blocked') {
        setError(
          'حساب السائق بتاعك موقوف أو مرفوض حاليًا، فمش هينفع تعرض رحلة كسائق دلوقتي.',
        );
        return;
      }
      if (driverGate === 'not-driver') {
        setError(
          'وضع السائق للسائقين الموثّقين بس. لو عندك عربية، سجّل كسائق من ملفك الشخصي.',
        );
        return;
      }
      if (driverGate === 'no-profile') {
        setError(
          'محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.',
        );
        return;
      }
      // 'verified' أو 'fallback' (القراءة فشلت) → كمّل بإدخال السائق زي ما هو.

      // اشتراك السائق ممكن يخلص أو يتلغي والفورم مفتوحة، فاقرأ أحدث صف
      // اشتراك لحظة الإرسال بدل ما السائق يكمّل لحد النشر ويصطدم بحارس
      // قاعدة البيانات من غير تفسير. فشل القراءة = كمّل (الحارس هو الضمان).
      if (db && activeUserId) {
        try {
          const { data, error } = await db
            .from('driver_subscriptions')
            .select('*')
            .eq('user_id', activeUserId)
            .order('created_at', { ascending: false })
            .limit(1);
          if (!error) {
            const latest = ((data ?? []) as DriverSubscription[])[0] ?? null;
            const activeSub = subscriptionIsActive(latest);
            setSubscriptionActive(activeSub);
            if (!activeSub) {
              setError(
                'اشتراكك كسائق مش مفعّل، فمش هتقدر تعرض رحلة دلوقتي. فعّل الاشتراك الشهري (٢٠٠ جنيه) من صفحة الاشتراك وارجع كمّل.',
              );
              return;
            }
          }
        } catch {
          // Live read failed — the DB publish guard still backstops.
        }
      }

      const payload = {
        campus_id: campusId ?? 'preview-campus',
        user_id: activeUserId ?? 'preview-user',
        preferred_mode: role === 'driver_verified' ? mode : 'rider_split',
        destination_label: encodedDestinationLabel,
        destination_point: isGoingToCampus ? null : destinationPoint,
        departure_window_start: start.toISOString(),
        departure_window_end: end.toISOString(),
        seats_needed: seatsNeeded,
        gender_policy: genderPolicy,
        max_wait_minutes: maxWaitMinutes,
        status: 'searching',
        expires_at: expiresAt.toISOString(),
      };

      if (!db) {
        const previewIntentId = `preview-intent-${Date.now()}`;
        window.localStorage.setItem(
          'fareshare_preview_intent',
          JSON.stringify({ ...payload, id: previewIntentId }),
        );
        router.push(`/matches?intent=${encodeURIComponent(previewIntentId)}`);
        return;
      }

      const { data, error: insertError } = await db
        .from('commute_intents')
        .insert(payload)
        .select('id')
        .single();

      if (insertError) {
        throw insertError;
      }

      const inserted = data as { id: string } | null;
      if (!inserted?.id) {
        throw new Error('Missing commute intent id');
      }

      router.push(`/matches?intent=${encodeURIComponent(inserted.id)}`);
    } catch (caughtError: unknown) {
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
        setSubscriptionActive(false);
        setError('اشتراكك كسائق مش مفعّل، فمش هتقدر تعرض رحلة دلوقتي. فعّل الاشتراك الشهري (٢٠٠ جنيه) من صفحة الاشتراك وارجع كمّل.');
      } else if (/trip_creation_rate_limited/i.test(message)) {
        setError('عملت رحلات كتير في وقت قصير — استنى شوية وبعدين جرب تاني.');
      } else if (/intent_creation_rate_limited/i.test(message)) {
        setError('عملت طلبات كتير في وقت قصير — استنى شوية وبعدين جرب تاني.');
      } else if (/gender policy does not match/i.test(message)) {
        setError('مينفعش تعمل رحلة للنوع التاني بس — اختار «مفيش تفضيل» أو نوعك إنت.');
      } else if (/already have an active trip/i.test(message)) {
        setError('عندك رحلة شغالة دلوقتي — اخرج من الجروب الحالي الأول عشان تقدر تعمل رحلة جديدة.');
      } else if (isConflict && isDriverOffer) {
        if (activeUserId) {
          const found = await loadExistingIntent(activeUserId);
          if (found) {
            setExistingIntent(found);
            setError('عندك طلب تنقّل شغال بالفعل — كمّل عليه من فوق أو ألغه واعمل طلب جديد.');
          } else {
            // No searching intent for the live account, so the WRITE_CONFLICT
            // was not a duplicate: the only other reachable cause is the
            // user_id FK (live account has no user_profiles row, i.e. the
            // account switched after mount to an unfinished account). The
            // oracle is sound here — the partial unique index
            // idx_one_active_intent_per_user (user_id WHERE status='searching')
            // matches loadExistingIntent's filter exactly, and the re-read
            // runs AFTER the failed insert, so a real duplicate would be
            // found. Clear any stale mount-time intent banner, then split
            // by live session vs mount-time id (PR #56 pattern).
            setExistingIntent(null);
            if (activeUserId !== userId) {
              setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
            } else {
              setError('حصلت مشكلة وإحنا بنحفظ مشوارك. جرّب تاني كده.');
            }
          }
        } else {
          setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
        }
      } else if (isConflict) {
        // تعارض الراكب هنا RLS مش duplicate (مفيش intent يتكرر في المسار ده
        // ولا unique قابل للوصول على trips): صنّفه بالحالة الحية اللي اتقريت
        // لحظة الإرسال، ولو قراءتها فشلت استخدم لقطة التحميل.
        if (liveStudentStatus === undefined) {
          if (profile) {
            setError('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
          } else {
            setError('محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.');
          }
        } else if (liveStudentStatus === null) {
          setError('محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.');
        } else if (liveStudentStatus === 'verified') {
          // التوثيق الحي سليم؛ يبقى انتهاء الجلسة أو تبديل الحساب لحظة الحفظ.
          setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
        } else if (liveStudentStatus === 'suspended') {
          // التعليق مالوش علاج بإعادة رفع مستند التوثيق.
          setError('حصلت مشكلة وإحنا بنحفظ مشوارك. جرّب تاني كده.');
        } else {
          // pending_review أو unverified أو rejected: المستخدم غير موثّق حاليًا.
          setError('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
        }
      } else {
        setError('حصلت مشكلة وإحنا بنحفظ مشوارك. جرّب تاني كده.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function retireAndResubmit() {
    if (!existingIntent || cancellingIntent || submitting) return;
    const db = getDb();
    if (!db || !userId) return;
    setCancellingIntent(true);
    setError(null);
    try {
      const { data, error: cancelError } = await db
        .from("commute_intents")
        .update({ status: "cancelled" })
        .eq("id", existingIntent.id)
        .eq("user_id", userId)
        .eq("status", "searching")
        .select("id");
      if (cancelError) throw cancelError;
      if (!data || data.length === 0) {
        // الـ 0-row update بيحصل كمان مع expired session، فالـ oracle read بيفرّق ده عن تغيّر حالة الـ intent.
        const oracle = await db
          .from("commute_intents")
          .select("id,status")
          .eq("id", existingIntent.id)
          .maybeSingle();
        const oracleRow = oracle.data as { id?: string; status?: string } | null;

        if (oracle.error || oracleRow) {
          // الـ intent اتغيّر حالته من مكان تاني (اتطابق أو اتلغى) — امسح البانر وخلّي المستخدم يجرّب الحفظ تاني.
          setExistingIntent(null);
          setError('الطلب القديم اتغيّر حالته. دوس «يلا دوّر على مشوار» تاني.');
          return;
        }

        setExistingIntent(null);
        saveFormDraft();
        setError('انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.');
        return;
      }
      setExistingIntent(null);
      await handleSubmit();
    } catch {
      setError('مقدرناش نلغي الطلب القديم. حدّث الصفحة وجرّب تاني.');
    } finally {
      setCancellingIntent(false);
    }
  }

  const isDriverMode = role === 'driver_verified' && mode === 'driver_carpool';
  const subscriptionBlocked = isDriverMode && subscriptionActive === false;

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-screen bg-[#12181A] px-4 py-6 text-[#F2F6F7]"
    >
      <div className="mx-auto max-w-[430px] pb-28">
        <div className="mb-5 text-center">
          <h1 className="text-3xl font-black">
            {isDriverMode ? 'اعرض رحلتك' : 'مشوار جديد'}
          </h1>
          <p className="mt-1.5 text-sm font-bold leading-6 text-[#9BAEB3]">
            {isDriverMode
              ? 'اختار خطك والأماكن الفاضية، وبعدها حدّد سعر المقعد وافتح رحلتك للركاب'
              : 'اختار التفاصيل وهنفتح لك جروب على خطك تستنى فيه الناس'}
          </p>
        </div>

        {previewMode && (
          <div className="fs-pop-in mb-4 rounded-2xl border border-[#2F3F44] bg-[#1A2326] p-4 text-sm font-bold leading-6 text-[#FFB03A]">
            وضع المعاينة شغّال: مفيش اتصال بالسيرفر دلوقتي، فهنكمّل ببيانات
            تجريبية محفوظة على جهازك من غير ما أي حاجة تضيع أو تبوظ.
          </div>
        )}

        {driverNotice && (
          <div className="mb-4 rounded-2xl border border-[#2F3F44] bg-[#1A2326] p-4 text-sm font-bold leading-6 text-[#FFB03A]">
            <p>{driverNotice}</p>
            <Link
              href="/driver/vehicles"
              className="mt-2 inline-block font-black text-[#FFB03A] underline underline-offset-4"
            >
              سجّل كسائق من هنا
            </Link>
          </div>
        )}

        {subscriptionBlocked && (
          <div className="fs-pop-in mb-4 rounded-2xl border border-[rgba(255,176,58,0.45)] bg-[#1A2326] p-4 text-sm font-bold leading-6 text-[#F2F6F7]">
            <p>
              اشتراكك كسائق مش مفعّل لشهر ده، فمش هتقدر تعرض رحلة دلوقتي.
              الاشتراك ٢٠٠ جنيه في الشهر، والفلوس اللي بتاخدها من الركاب
              كلها ليك.
            </p>
            <Link
              href="/driver/subscription"
              className="tap mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-[#FF9605] px-4 py-2 font-black text-[#171717]"
            >
              فعّل اشتراكك من هنا
            </Link>
          </div>
        )}

        {!missingOnboarding &&
        profile &&
        profile.student_status !== 'verified' ? (
          <div className="fs-pop-in mb-4 rounded-2xl border border-[#2F3F44] bg-[#1A2326] p-4 text-sm font-bold leading-6 text-[#F2F6F7]">
            <p>
              {profile.student_status === 'pending_review'
                ? 'كارنيهك لسه بيتراجع — أول ما يتوافق عليه هتقدر تعمل رحلة أو تنضم لجروبات.'
                : profile.student_status === 'suspended'
                  ? 'حسابك موقوف حاليًا، فمش هتقدر تنشئ مشاوير دلوقتي.'
                  : 'ارفع كارنيه الجامعة من ملفك الشخصي عشان تتوثق وتقدر تكمل حجز مشاويرك.'}
            </p>
            <Link
              href="/profile"
              className="mt-2 inline-block font-black text-[#FFB03A] underline underline-offset-4"
            >
              افتح ملفك الشخصي
            </Link>
          </div>
        ) : null}

        {missingOnboarding && (
          <div className="mb-4 rounded-2xl border border-[#2F3F44] bg-[#1A2326] p-4 text-sm font-bold leading-6 text-[#F2F6F7]">
            <p>لسه محتاجين نكمّل بيانات حسابك الجامعي قبل ما تبدأ مشوار حقيقي.</p>
            <Link
              href="/onboarding"
              className="mt-2 inline-block font-black text-[#FFB03A] underline underline-offset-4"
            >
              كمّل التعريف من هنا
            </Link>
          </div>
        )}

        {existingIntent && (
          <div className="fs-pop-in mb-4 rounded-2xl border border-[#2F3F44] bg-[#1A2326] p-4 text-sm font-bold leading-6 text-[#FFB03A]">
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
                className="inline-flex min-h-[44px] items-center rounded-xl bg-[#FF9605] px-4 py-2 font-bold text-[#171717]"
              >
                كمّل على طلبك الحالي
              </Link>
              <button
                type="button"
                onClick={() => void retireAndResubmit()}
                disabled={cancellingIntent || submitting}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[#2F3F44] bg-[#232F33] px-4 py-2 font-bold text-[#F2F6F7] transition disabled:opacity-60"
              >
                {cancellingIntent ? 'بنلغي الطلب القديم…' : 'ألغي الطلب القديم وكمّل بالطلب الجديد'}
              </button>
            </div>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-3"
        >
          {role === 'driver_verified' ? (
            <section className="fs-pop-in rounded-3xl border border-[#2F3F44] bg-[#1A2326] p-4">
              <label className="mb-3 block text-lg font-black">نفسك في إيه؟</label>
              <div className="grid grid-cols-2 gap-2 rounded-2xl bg-[#232F33] p-1.5">
                {MODE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setMode(option.value)}
                    aria-pressed={mode === option.value}
                    className={`tap flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 py-3 text-sm font-bold transition ${
                      mode === option.value
                        ? 'bg-[#FF9605] text-[#171717] shadow-sm'
                        : 'text-[#9BAEB3]'
                    }`}
                  >
                    {option.value === 'driver_carpool' ? (
                      <Car className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Users className="h-5 w-5" aria-hidden="true" />
                    )}
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-sm leading-6 text-[#9BAEB3]">
                {selectedModeDescription}
              </p>
            </section>
          ) : null}

          {/* Taha (2026-12-10): everything in ONE «تفاصيل الجروب» card,
              choices open a dropdown list, no «هتتحرك إمتى» — departure
              is now. */}
          <section className="fs-pop-in rounded-3xl border border-[#2F3F44] bg-[#1A2326] p-4">
            <h2 className="mb-4 text-lg font-black">{isDriverMode ? 'تفاصيل الرحلة' : 'تفاصيل الجروب'}</h2>
            <label htmlFor="zone" className="mb-2 block font-black">رايح فين؟</label>
            <div className="relative">
            <select
              id="zone"
              value={selectedCorridor ?? ''}
              onChange={(event) => {
                const corridor = CORRIDORS.find(
                  (item) => item.label === event.target.value,
                );
                if (corridor) chooseCorridor(corridor);
              }}
              className="min-h-[56px] w-full appearance-none rounded-2xl border border-[#2F3F44] bg-[#232F33] py-3 pe-11 ps-4 text-[16px] font-black text-[#F2F6F7] outline-none transition focus:border-[#FFB03A]"
            >
              <option value="" disabled>اختار المنطقة</option>
              {CORRIDORS.map((corridor) => (
                <option key={corridor.label} value={corridor.label}>
                  {corridor.label}
                </option>
              ))}
            </select>
              <ChevronDown className="pointer-events-none absolute end-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9BAEB3]" aria-hidden="true" />
            </div>
            <label htmlFor="seats" className="mb-2 mt-5 block font-black">{isDriverMode ? 'عندك كام مكان فاضي في العربية؟' : 'محتاج كام مكان؟'}</label>
            <div className="relative">
            <select
              id="seats"
              value={seatsNeeded}
              onChange={(event) => setSeatsNeeded(Number(event.target.value))}
              className="min-h-[56px] w-full appearance-none rounded-2xl border border-[#2F3F44] bg-[#232F33] py-3 pe-11 ps-4 text-[16px] font-black text-[#F2F6F7] outline-none transition focus:border-[#FFB03A]"
            >
              <option value={1}>{isDriverMode ? 'مكان فاضي واحد' : 'مكان واحد'}</option>
              <option value={2}>{isDriverMode ? 'مكانين فاضيين' : 'مكانين'}</option>
              <option value={3}>{isDriverMode ? '٣ أماكن فاضية' : '٣ أماكن'}</option>
            </select>
              <ChevronDown className="pointer-events-none absolute end-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9BAEB3]" aria-hidden="true" />
            </div>
            <label htmlFor="gender-policy" className="mb-2 mt-5 block font-black">{isDriverMode ? 'الركاب مين؟' : 'الجروب لمين؟'}</label>
            <div className="relative">
            <select
              id="gender-policy"
              value={genderPolicy}
              onChange={(event) => setGenderPolicy(event.target.value)}
              className="min-h-[56px] w-full appearance-none rounded-2xl border border-[#2F3F44] bg-[#232F33] py-3 pe-11 ps-4 text-[16px] font-black text-[#F2F6F7] outline-none transition focus:border-[#FFB03A]"
            >
              <option value="any">أي حد</option>
              {profile?.gender === 'female' ? (
                <option value="female_only">بنات بس</option>
              ) : null}
              {profile?.gender === 'male' ? (
                <option value="male_only">ولاد بس</option>
              ) : null}
            </select>
              <ChevronDown className="pointer-events-none absolute end-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9BAEB3]" aria-hidden="true" />
            </div>
            <label htmlFor="max-wait" className="mb-2 mt-5 block font-black">{isDriverMode ? 'تستنى الركاب قد إيه؟' : 'تستنى قد إيه؟'}</label>
            <div className="relative">
            <select
              id="max-wait"
              value={maxWaitMinutes}
              onChange={(event) => setMaxWaitMinutes(Number(event.target.value))}
              className="min-h-[56px] w-full appearance-none rounded-2xl border border-[#2F3F44] bg-[#232F33] py-3 pe-11 ps-4 text-[16px] font-black text-[#F2F6F7] outline-none transition focus:border-[#FFB03A]"
            >
              <option value={5}>٥ دقائق</option>
              <option value={10}>١٠ دقائق</option>
              <option value={15}>١٥ دقيقة</option>
              <option value={20}>٢٠ دقيقة</option>
              <option value={30}>٣٠ دقيقة</option>
            </select>
              <ChevronDown className="pointer-events-none absolute end-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#9BAEB3]" aria-hidden="true" />
            </div>
          </section>

          {error && (
            <div
              ref={errorRef}
              role="alert"
              className="rounded-2xl border border-[rgba(248,113,113,0.4)] bg-[rgba(248,113,113,0.1)] p-4 text-sm font-bold leading-6 text-[#F87171]"
            >
              {error}
            </div>
          )}

          <div className="fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 px-4">
            <button
              type="submit"
              disabled={submitting}
              className="tap mx-auto block min-h-[60px] w-full max-w-[398px] rounded-2xl bg-[#FF9605] px-5 py-4 text-lg font-black text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00] disabled:cursor-wait disabled:opacity-60"
            >
            {submitting
              ? isDriverMode
                ? 'ثواني ونجهّز رحلتك…'
                : 'ثواني ونفتح الجروب…'
              : subscriptionBlocked
                ? 'فعّل اشتراكك الأول'
                : isDriverMode
                  ? 'كمّل: حدّد سعر المقعد'
                  : 'أنشئ الرحلة وادخل الجروب'}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

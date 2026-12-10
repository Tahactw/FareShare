'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { getDb, getLiveSessionUserId, getSessionUser, isBackendConfigured } from '@/lib/backend';
import { useUserRole } from '@/lib/useUserRole';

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
  departureAfterMinutes: number;
  useCustomDeparture: boolean;
  customDepartureAt: string;
  seatsNeeded: number;
  genderPolicy: string;
  maxWaitMinutes: number;
};

const DRAFT_STORAGE_KEY = 'fareshare_commute_draft';

const CORRIDORS: Corridor[] = [
  { label: 'مدينة نصر', lat: 30.0566, lng: 31.326 },
  { label: 'الكوربة ومصر الجديدة', lat: 30.0919, lng: 31.3256 },
  { label: 'التجمع الخامس', lat: 30.0074, lng: 31.4289 },
  { label: 'المعادي', lat: 29.9602, lng: 31.2769 },
  { label: 'الدقي والزمالك', lat: 30.0383, lng: 31.2119 },
  { label: 'الرحاب ومدينتي', lat: 30.0561, lng: 31.4873 },
  { label: 'العبور', lat: 30.2290, lng: 31.4733 },
];

const MODE_OPTIONS: Array<{
  value: ModePreference;
  label: string;
  description: string;
}> = [
  {
    value: 'either',
    label: 'الاتنين ينفعوا',
    description: 'هنطابقك كراكب أو كسائق حسب أنسب مشوار متاح على خطك.',
  },
  {
    value: 'driver_carpool',
    label: 'أسوق وأكسب (سائق)',
    description: 'هتعرض الأماكن الفاضية في عربيتك وتقسّم التكلفة مع الركاب.',
  },
  {
    value: 'rider_split',
    label: 'أركب وأقسّم (راكب)',
    description: 'هتركب مع سوّاق على خطك وتقسّم معاه تكلفة المشوار.',
  },
];

const DEPARTURE_OPTIONS = [
  { minutes: 0, label: 'دلوقتي' },
  { minutes: 15, label: 'بعد ربع ساعة' },
  { minutes: 30, label: 'بعد نص ساعة' },
];

function randomShareToken() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `share-${Date.now()}-${Math.random().toString(36).slice(2)}`;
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
  const [departureAfterMinutes, setDepartureAfterMinutes] = useState(0);
  const [useCustomDeparture, setUseCustomDeparture] = useState(false);
  const [customDepartureAt, setCustomDepartureAt] = useState('');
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
          setMode(draft.mode);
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
          typeof draft.departureAfterMinutes === 'number' &&
          DEPARTURE_OPTIONS.some(
            (option) => option.minutes === draft.departureAfterMinutes,
          )
        ) {
          setDepartureAfterMinutes(draft.departureAfterMinutes);
        }

        if (typeof draft.useCustomDeparture === 'boolean') {
          setUseCustomDeparture(draft.useCustomDeparture);
        }

        if (typeof draft.customDepartureAt === 'string') {
          setCustomDepartureAt(draft.customDepartureAt);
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
  useEffect(() => {
    if (role === 'loading' || role === 'driver_verified') {
      return;
    }

    if (mode !== 'rider_split') {
      setMode('rider_split');
      setDriverNotice(
        role === 'driver_pending'
          ? 'طلبك كسائق لسه قيد المراجعة — هتقدر تعرض رحلات أول ما يتوافق عليه.'
          : 'وضع السائق للسائقين الموثّقين بس. لو عندك عربية، سجّل كسائق من ملفك الشخصي.',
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
      departureAfterMinutes,
      useCustomDeparture,
      customDepartureAt,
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

    try {
      // Validate EVERYTHING first — guests must see Arabic validation
      // errors here, before any draft-save or redirect to /auth.
      if (!selectedCorridor) {
        setError('اختار المنطقة الأول عشان نحدد خط مشوارك.');
        return;
      }

      const cleanDestination = destination.trim();
      if (!cleanDestination) {
        setError(
          isGoingToCampus
            ? 'اكتب مكان الركوب بالظبط الأول.'
            : 'اكتب مكان النزول بالظبط الأول.',
        );
        return;
      }

      let start: Date;

      if (useCustomDeparture) {
        if (!customDepartureAt) {
          setError('اختار اليوم والساعة اللي عايز تتحرك فيهم.');
          return;
        }

        const customStart = new Date(customDepartureAt);

        if (Number.isNaN(customStart.getTime())) {
          setError('المعاد اللي اخترته مش صحيح. اختار يوم وساعة تانيين.');
          return;
        }

        if (customStart.getTime() <= Date.now()) {
          setError('اختار معاد جاي، مش معاد فات.');
          return;
        }

        start = customStart;
      } else {
        start = new Date(
          Date.now() + departureAfterMinutes * 60 * 1000,
        );
      }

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
        if (profile && profile.student_status !== 'verified') {
          setError(
            'لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.',
          );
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
      const exactDetailLabel = isGoingToCampus
        ? 'مكان الركوب'
        : 'مكان النزول';

      // The current intent payload has no direction column, so the complete
      // route is encoded in destination_label without adding any DB fields.
      const encodedDestinationLabel = `${finalDestinationLabel} (من ${originLabel} — ${exactDetailLabel}: ${cleanDestination})`;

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
      if (/gender policy does not match/i.test(message)) {
        setError('مينفعش تعمل رحلة للنوع التاني بس — اختار «مفيش تفضيل» أو نوعك إنت.');
      } else if (/already have an active trip/i.test(message)) {
        setError('عندك رحلة فعالة بالفعل — خلّصها أو ألغيها الأول وبعدين اعمل واحدة جديدة.');
      } else if (isConflict && isDriverOffer) {
        if (activeUserId) {
          const found = await loadExistingIntent(activeUserId);
          if (found) setExistingIntent(found);
        }
        setError('عندك طلب تنقّل شغال بالفعل — كمّل عليه من فوق أو ألغه واعمل طلب جديد.');
      } else if (isConflict) {
        // Rider path: no intent exists to duplicate — the trips insert was
        // rejected because the server does not see a verified student
        // (no profile row, or student_status flipped after the page
        // loaded). Reuse the two existing messages from this same file:
        // profile seen at mount -> verification message (same copy as the
        // rider pre-check); profile null -> onboarding message (same copy
        // as the !campusId || !activeUserId guard).
        if (profile) {
          setError('لازم توثيق الطالب يخلص الأول عشان تقدر تنشئ رحلة — كمّل التوثيق من ملفك الشخصي.');
        } else {
          setError('محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.');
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
        // الـ intent اتغيّر حالته من مكان تاني (اتطابق أو اتلغى) — امسح البانر وخلّي المستخدم يجرّب الحفظ تاني.
        setExistingIntent(null);
        setError('الطلب القديم اتغيّر حالته. دوس «يلا دوّر على مشوار» تاني.');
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

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-screen bg-[#12181A] px-4 py-6 text-[#F2F6F7]"
    >
      <div className="mx-auto max-w-2xl">
        <div className="mb-6">
          <p className="mb-1 text-sm font-semibold text-[#FFB03A]">
            FareShare
          </p>
          <h1 className="text-3xl font-black">مشوار جديد</h1>
          <p className="mt-2 text-slate-600">
            قولنا رايح فين وإمتى، وهنفتح لك جروب على خطك تستنى فيه الناس.
          </p>
        </div>

        {previewMode && (
          <div className="fs-pop-in mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
            وضع المعاينة شغّال: مفيش اتصال بالسيرفر دلوقتي، فهنكمّل ببيانات
            تجريبية محفوظة على جهازك من غير ما أي حاجة تضيع أو تبوظ.
          </div>
        )}

        {driverNotice && (
          <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
            <p>{driverNotice}</p>
            <Link
              href="/driver/vehicles"
              className="mt-2 inline-block font-bold text-amber-800 underline underline-offset-4"
            >
              سجّل كسائق من هنا
            </Link>
          </div>
        )}

        {!missingOnboarding &&
        profile &&
        profile.student_status !== 'verified' ? (
          <div className="fs-pop-in mb-4 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950">
            <p>
              {profile.student_status === 'pending_review'
                ? 'توثيق كارنيهك قيد المراجعة. تقدر تسيب طلبك دلوقتي، والحجز بيكمل أول ما التوثيق يخلص.'
                : 'ارفع كارنيه الجامعة من ملفك الشخصي عشان تتوثق وتقدر تكمل حجز مشاويرك.'}
            </p>
            <Link
              href="/profile"
              className="mt-2 inline-block font-bold text-sky-700 underline underline-offset-4"
            >
              افتح ملفك الشخصي
            </Link>
          </div>
        ) : null}

        {missingOnboarding && (
          <div className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950">
            <p>لسه محتاجين نكمّل بيانات حسابك الجامعي قبل ما تبدأ مشوار حقيقي.</p>
            <Link
              href="/onboarding"
              className="mt-2 inline-block font-bold text-sky-700 underline underline-offset-4"
            >
              كمّل التعريف من هنا
            </Link>
          </div>
        )}

        {existingIntent && (
          <div className="fs-pop-in mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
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
                className="inline-flex min-h-[44px] items-center rounded-xl border border-amber-300 bg-white px-4 py-2 font-bold text-amber-900 transition disabled:opacity-60"
              >
                {cancellingIntent ? 'بنلغي الطلب القديم…' : 'ألغي الطلب القديم وكمّل بالطلب الجديد'}
              </button>
            </div>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"
        >
          {role === 'driver_verified' ? (
            <section>
              <label className="mb-3 block font-bold">نفسك في إيه؟</label>
              <div className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-100 p-1.5">
                {MODE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setMode(option.value)}
                    aria-pressed={mode === option.value}
                    className={`min-h-14 rounded-xl px-2 py-3 text-sm font-bold transition ${
                      mode === option.value
                        ? 'bg-[#FF9605] text-[#171717] shadow-sm'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-sm leading-6 text-[#9BAEB3]">
                {selectedModeDescription}
              </p>
            </section>
          ) : null}

          <section>
            <label htmlFor="destination" className="mb-2 block font-bold">
              {isGoingToCampus
                ? 'هتركب من فين بالظبط؟'
                : 'هتنزل فين بالظبط؟'}
            </label>
            <input
              id="destination"
              type="text"
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              placeholder={
                isGoingToCampus
                  ? 'مثلاً: موقف عباس العقاد أو اسم الشارع'
                  : 'مثلاً: اسم الشارع أو أقرب علامة مميزة'
              }
              className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 outline-none transition focus:border-[#FFB03A] focus:ring-4 focus:ring-blue-100"
            />

            <p className="mb-2 mt-4 text-sm font-semibold text-slate-600">
              {isGoingToCampus
                ? 'اختار منطقة الركوب (مطلوب)'
                : 'اختار منطقة قريبة من وجهتك (مطلوب)'}
            </p>
            <div className="flex flex-wrap gap-2">
              {CORRIDORS.map((corridor) => (
                <button
                  key={corridor.label}
                  type="button"
                  onClick={() => chooseCorridor(corridor)}
                  aria-pressed={selectedCorridor === corridor.label}
                  className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${
                    selectedCorridor === corridor.label
                      ? 'border-[#3B82F6] bg-[#FF9605] text-[#171717]'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#3B82F6]'
                  }`}
                >
                  {corridor.label}
                </button>
              ))}
            </div>
            {destinationPoint && (
              <p className="mt-3 text-xs leading-5 text-slate-500">
                بنحدد نقطة تقريبية لمركز المنطقة، ونقطة التجمع النهائية
                بتتفقوا عليها مع بعض في لوبي الرحلة.
              </p>
            )}
          </section>

          <section>
            <label className="mb-3 block font-bold">هتتحرك إمتى؟</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {DEPARTURE_OPTIONS.map((option) => {
                const isActive =
                  !useCustomDeparture &&
                  departureAfterMinutes === option.minutes;

                return (
                  <button
                    key={option.minutes}
                    type="button"
                    onClick={() => {
                      setUseCustomDeparture(false);
                      setDepartureAfterMinutes(option.minutes);
                    }}
                    aria-pressed={isActive}
                    className={`rounded-2xl border px-3 py-3 text-sm font-bold transition ${
                      isActive
                        ? 'border-[#3B82F6] bg-[#FF9605] text-[#171717]'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-[#3B82F6]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setUseCustomDeparture(true)}
                aria-pressed={useCustomDeparture}
                className={`rounded-2xl border px-3 py-3 text-sm font-bold transition ${
                  useCustomDeparture
                    ? 'border-[#3B82F6] bg-[#FF9605] text-[#171717]'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#3B82F6]'
                }`}
              >
                وقت تاني
              </button>
            </div>

            {useCustomDeparture && (
              <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50/60 p-4">
                <label
                  htmlFor="custom-departure"
                  className="mb-2 block text-sm font-bold"
                >
                  اختار اليوم ومعاد الحركة
                </label>
                <input
                  id="custom-departure"
                  type="datetime-local"
                  lang="ar-EG"
                  dir="ltr"
                  value={customDepartureAt}
                  onChange={(event) =>
                    setCustomDepartureAt(event.target.value)
                  }
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-left outline-none transition focus:border-[#FFB03A] focus:ring-4 focus:ring-blue-100"
                />
                <p className="mt-2 text-xs leading-5 text-slate-500">
                  ينفع تختار معاد محاضرة أو أي معاد جاي يناسب مشوارك.
                </p>
                {customDepartureAt &&
                  !Number.isNaN(new Date(customDepartureAt).getTime()) &&
                  new Date(customDepartureAt).getTime() > Date.now() && (
                  <p className="mt-2 text-sm font-bold text-[#FFB03A]">
                    المعاد اللي اخترته:{" "}
                    {new Intl.DateTimeFormat("ar-EG", {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                      hour: "numeric",
                      minute: "2-digit",
                    }).format(new Date(customDepartureAt))}
                  </p>
                )}
              </div>
            )}

            <p className="mt-2 text-xs text-slate-500">
              هندوّر في فترة نص ساعة من المعاد اللي اخترته.
            </p>
          </section>

          <section className="grid gap-5 sm:grid-cols-2">
            <div>
              <label className="mb-2 block font-bold">محتاج كام مكان؟</label>
              <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-2">
                <button
                  type="button"
                  onClick={() =>
                    setSeatsNeeded((current) => Math.max(1, current - 1))
                  }
                  disabled={seatsNeeded === 1}
                  aria-label="قلل عدد الأماكن"
                  className="h-11 w-11 rounded-xl bg-slate-100 text-2xl font-bold disabled:opacity-40"
                >
                  −
                </button>
                <span className="text-xl font-black">{seatsNeeded}</span>
                <button
                  type="button"
                  onClick={() =>
                    setSeatsNeeded((current) => Math.min(3, current + 1))
                  }
                  disabled={seatsNeeded === 3}
                  aria-label="زود عدد الأماكن"
                  className="h-11 w-11 rounded-xl bg-slate-100 text-2xl font-bold disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="gender-policy" className="mb-2 block font-bold">
                تفضيل الركاب
              </label>
              <select
                id="gender-policy"
                value={genderPolicy}
                onChange={(event) => setGenderPolicy(event.target.value)}
                className="min-h-[60px] w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#FFB03A]"
              >
                <option value="any">مفيش تفضيل</option>
                {profile?.gender === 'female' ? (
                  <option value="female_only">بنات بس</option>
                ) : null}
                {profile?.gender === 'male' ? (
                  <option value="male_only">ولاد بس</option>
                ) : null}
              </select>
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between gap-3">
              <label htmlFor="max-wait" className="font-bold">
                تستنى قد إيه؟
              </label>
              <span className="rounded-full bg-blue-50 px-3 py-1 text-sm font-bold text-blue-800">
                {maxWaitMinutes} دقيقة
              </span>
            </div>
            <input
              id="max-wait"
              type="range"
              min={5}
              max={30}
              step={5}
              value={maxWaitMinutes}
              onChange={(event) =>
                setMaxWaitMinutes(Number(event.target.value))
              }
              className="w-full accent-[#3B82F6]"
            />
            <div className="mt-1 flex justify-between text-xs text-slate-500">
              <span>٥ دقائق</span>
              <span>٣٠ دقيقة</span>
            </div>
          </section>

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold leading-6 text-red-800"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-2xl bg-[#FF9605] px-5 py-4 text-lg font-black text-[#171717] shadow-sm transition hover:bg-[#F08C00] disabled:cursor-wait disabled:opacity-60"
          >
            {submitting
              ? 'ثواني ونفتح الجروب…'
              : role === 'driver_verified' && mode === 'driver_carpool'
                ? 'يلا دوّر على مشوار'
                : 'أنشئ الرحلة وادخل الجروب'}
          </button>
        </form>
      </div>
    </main>
  );
}

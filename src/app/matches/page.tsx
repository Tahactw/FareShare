'use client';

import { motion } from 'motion/react';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, Compass, Radar } from 'lucide-react';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { getDb } from '@/lib/backend';
import { useUserRole } from '@/lib/useUserRole';

type TripMode = 'driver_carpool' | 'rider_split';

type OfferVehicle = {
  id: string;
  make: string;
  model: string;
  model_year: number;
  color: string;
  plate_number: string;
  max_passenger_seats: number;
  is_default: boolean;
};

type IntentRecord = {
  id: string;
  campus_id: string;
  user_id: string;
  preferred_mode: string | null;
  destination_label: string;
  destination_point: string | null;
  departure_window_start: string;
  departure_window_end: string;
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
    preferred_mode: 'rider_split',
    destination_label: 'التجمع الخامس',
    destination_point: 'POINT(31.4289 30.0074)',
    departure_window_start: start.toISOString(),
    departure_window_end: end.toISOString(),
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
  // Round 21: a pending (unverified) student reaches real matches — the
  // matcher is SECURITY DEFINER — but reserve_trip_seat raises 'Account
  // not verified'. The old generic "seat full" message hid the real cause;
  // this banner names it and points at the profile instead.
  const [verificationBlock, setVerificationBlock] = useState(false);
  const [requestMissing, setRequestMissing] = useState(false);
  const [reservingId, setReservingId] = useState<string | null>(null);
  const [startingLobby, setStartingLobby] = useState(false);
  const { role, profile } = useUserRole();

  // Round 17 — driver offer state. Until this round there was NO way to
  // create a driver_carpool trip from the UI at all (the only trips insert
  // was the rider_split lobby): a verified driver tapping "اعرض مشوار"
  // ended on an empty matches screen. The summary page already prices
  // driver_carpool trips as seats × price_per_seat_egp, so only the
  // creation step was missing.
  const [offerVehicles, setOfferVehicles] = useState<OfferVehicle[]>([]);
  const [offerLoading, setOfferLoading] = useState(false);
  const [offerVehicleId, setOfferVehicleId] = useState('');
  const [offerSeats, setOfferSeats] = useState('3');
  const [offerPrice, setOfferPrice] = useState('');
  const [offering, setOffering] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);

  const loadMatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    setVerificationBlock(false);
    setRequestMissing(false);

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

      if (intentError) {
        throw intentError;
      }
      if (!intentData) {
        setIntent(null);
        setMatches([]);
        setRequestMissing(true);
        return;
      }

      const currentIntent = intentData as unknown as IntentRecord;
      setIntent(currentIntent);

      const { data, error: matchError } = await db.rpc(
        'find_matching_trips',
        { p_intent_id: intentId },
      );

      if (matchError) {
        throw matchError;
      }

      const matched = (data ?? []) as unknown as MatchRow[];

      if (matched.length === 0 || !profile?.user_id) {
        setMatches(matched);
      } else {
        // /home بيخفي رحلات المستخدمين المحظورين في الاتجاهين (PR #2)، ولازم /matches يعمل كده.
        // المطابقة مش بترجع creator_id، فبنجيب منشئي الرحلات هنا ونستبعد أصحابها المحظورين فقط.
        try {
          const [blockedResult, tripsResult] = await Promise.all([
            db.rpc('list_blocked_user_ids'),
            db.from('trips')
              .select('id,creator_id')
              .in('id', matched.map((match) => match.trip_id)),
          ]);

          const blockedIds = new Set<string>();
          if (blockedResult.error) {
            const { data: myBlocks, error: myBlocksError } = await db.rpc(
              'list_my_blocks',
            );

            if (myBlocksError) {
              throw myBlocksError;
            }

            const myBlockRows = (myBlocks ?? []) as unknown as {
              blocked_id?: string;
            }[];
            for (const row of myBlockRows) {
              if (row.blocked_id) {
                blockedIds.add(row.blocked_id);
              }
            }
          } else {
            const blockedRows = (blockedResult.data ?? []) as unknown as {
              user_id?: string;
            }[];
            for (const row of blockedRows) {
              if (row.user_id) {
                blockedIds.add(row.user_id);
              }
            }
          }

          if (tripsResult.error) {
            throw tripsResult.error;
          }

          const tripRows = (tripsResult.data ?? []) as unknown as {
            id: string;
            creator_id: string | null;
          }[];
          const creatorsByTripId = new Map<string, string>();
          for (const trip of tripRows) {
            if (trip.creator_id) {
              creatorsByTripId.set(trip.id, trip.creator_id);
            }
          }

          setMatches(
            matched.filter((match) => {
              const creatorId = creatorsByTripId.get(match.trip_id);
              return !creatorId || !blockedIds.has(creatorId);
            }),
          );
        } catch {
          setMatches(matched);
        }
      }
    } catch {
      setMatches([]);
      setError('مش قادرين نوصل لنتائج المطابقة دلوقتي. جرّب تحدّث الصفحة.');
    } finally {
      setLoading(false);
    }
  }, [intentId, profile?.user_id]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  // Load the driver's verified vehicles when this is a driver offer intent.
  useEffect(() => {
    let active = true;

    async function loadOfferVehicles() {
      if (
        !intent ||
        intent.preferred_mode !== 'driver_carpool' ||
        role !== 'driver_verified'
      ) {
        if (active) {
          setOfferVehicles([]);
          setOfferLoading(false);
        }
        return;
      }

      const db = getDb();
      if (!db) {
        if (active) setOfferLoading(false);
        return;
      }

      setOfferLoading(true);
      try {
        const { data, error: vehiclesError } = await db
          .from('vehicles')
          .select(
            'id,make,model,model_year,color,plate_number,max_passenger_seats,is_default',
          )
          .eq('driver_id', intent.user_id)
          .eq('verification_status', 'verified')
          .order('is_default', { ascending: false })
          .order('created_at', { ascending: false });

        if (!active) return;
        if (vehiclesError) throw vehiclesError;

        const rows = (data ?? []) as unknown as OfferVehicle[];
        setOfferVehicles(rows);
        if (rows.length > 0) {
          setOfferVehicleId(rows[0].id);
          setOfferSeats(
            String(Math.max(1, Math.min(3, rows[0].max_passenger_seats))),
          );
        }
      } catch {
        if (active) setOfferVehicles([]);
      } finally {
        if (active) setOfferLoading(false);
      }
    }

    void loadOfferVehicles();

    return () => {
      active = false;
    };
  }, [intent, role]);

  const showNoRequestState = !intentId || requestMissing;
  const requestStepComplete = Boolean(intent) && !showNoRequestState;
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

  async function reserveSeat(match: MatchRow) {
    if (!intent) {
      return;
    }

    setReservingId(match.trip_id);
    setError(null);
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

      router.push(`/trips/${encodeURIComponent(match.trip_id)}/lobby`);
    } catch (e) {
      // Round 21: surface the real cause — an unverified account is not a
      // full seat. The RPC raises 'Account not verified or temporarily
      // restricted'; anything else keeps the generic message.
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      if (/departure window has ended/i.test(message)) {
        setError('وقت حجز المشوار ده خلص. جرّب مشوار تاني أو حدّث النتائج.');
      } else if (/not verified|temporarily restricted/i.test(message)) {
        setVerificationBlock(true);
      } else {
        setError('المكان ما اتحجزش. ممكن يكون اتملى، جرّب مشوار تاني أو حدّث النتائج.');
      }
    } finally {
      setReservingId(null);
    }
  }

  async function startSplitLobby() {
    if (!intent) {
      return;
    }

    const intentWindowEnded = !!intent.departure_window_end && new Date(intent.departure_window_end).getTime() < Date.now();
    if (intentWindowEnded) { setError('وقت طلب المشوار ده خلص. اعمل طلب مشوار جديد من صفحة «مشوار جديد».'); return; }

    setStartingLobby(true);
    setError(null);
    setVerificationBlock(false);

    try {
      const db = getDb();
      const boardingPin = String(Math.floor(1000 + Math.random() * 9000));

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
          seats_available: 3,
          gender_policy: intent.gender_policy ?? 'any',
          price_per_seat_egp: null,
          estimated_total_fare_egp: 200,
          actual_total_fare_egp: null,
          status: 'matching',
          boarding_pin: boardingPin,
          share_token: 'preview-share-token',
        });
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
          seats_available: 3,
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

      const { error: participantError } = await db
        .from('trip_participants')
        .insert({
          trip_id: createdTrip.id,
          user_id: intent.user_id,
          role: 'split_host',
          status: 'confirmed',
          seats_reserved: 1,
          dropoff_label: intent.destination_label,
        });

      if (participantError) {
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

      router.push(`/trips/${encodeURIComponent(createdTrip.id)}/lobby`);
    } catch {
      // Round 21: a trip insert is RLS-denied for unverified students and
      // PostgREST gives no distinguishable message, so interpret a failure
      // with the loaded profile — the server result already decided it.
      if (profile && profile.student_status !== "verified") {
        setVerificationBlock(true);
      } else {
        setError('معرفناش نفتح اللوبي دلوقتي. حاول تاني بعد ثواني.');
      }
    } finally {
      setStartingLobby(false);
    }
  }

  async function startDriverOffer() {
    if (!intent) {
      return;
    }

    setOfferError(null);

    const intentWindowEnded = !!intent.departure_window_end && new Date(intent.departure_window_end).getTime() < Date.now();
    if (intentWindowEnded) { setOfferError('وقت طلب المشوار ده خلص. اعمل طلب مشوار جديد من صفحة «مشوار جديد».'); return; }

    const vehicle =
      offerVehicles.find((row) => row.id === offerVehicleId) ?? null;

    if (!vehicle) {
      setOfferError('اختار عربية موثّقة الأول من صفحة عربياتي.');
      return;
    }

    const seats = Number(offerSeats);
    if (
      !Number.isFinite(seats) ||
      seats < 1 ||
      seats > vehicle.max_passenger_seats
    ) {
      setOfferError(
        `عدد المقاعد لازم يكون من ١ لـ ${vehicle.max_passenger_seats}.`,
      );
      return;
    }

    const price = Number(offerPrice);
    if (offerPrice.trim() === '' || !Number.isFinite(price) || price < 0) {
      setOfferError('اكتب سعر المقعد بالجنيه.');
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

      router.push(`/trips/${encodeURIComponent(createdTrip.id)}/lobby`);
    } catch {
      setOfferError('معرفناش نعرض الرحلة دلوقتي. حاول تاني بعد ثواني.');
    } finally {
      setOffering(false);
    }
  }

  const showDriverOffer =
    Boolean(intent) &&
    intent?.preferred_mode === 'driver_carpool' &&
    role === 'driver_verified';

  const selectedOfferVehicle =
    offerVehicles.find((row) => row.id === offerVehicleId) ?? null;

  const driverOffer = showDriverOffer ? (
    <section className="rounded-3xl border border-blue-200 bg-blue-50 p-5 text-start shadow-sm sm:p-6">
      <h2 className="text-xl font-black">اعرض رحلتك كسائق</h2>
      <p className="mt-2 text-sm leading-7 text-slate-600">
        اعرض الأماكن الفاضية في عربيتك على خطك، والركاب يحجزوا معاك من هنا.
        سعر المقعد اللي هتكتبه هو اللي هيدفعه كل راكب.
      </p>

      {offerLoading ? (
        <p className="mt-4 font-bold text-slate-600">بنجهّز عربياتك…</p>
      ) : offerVehicles.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">
          <p>
            لسه مفيش عربية موثّقة على حسابك. سجّل عربيتك الأول عشان تقدر
            تعرض رحلة.
          </p>
          <Link
            href="/driver/vehicles"
            className="mt-3 inline-flex rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white"
          >
            سجّل كسائق
          </Link>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {offerVehicles.length > 1 ? (
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-slate-700">
                العربية
              </span>
              <select
                value={offerVehicleId}
                onChange={(event) => {
                  const next = offerVehicles.find(
                    (row) => row.id === event.target.value,
                  );
                  setOfferVehicleId(event.target.value);
                  if (next) {
                    setOfferSeats(
                      String(
                        Math.max(1, Math.min(3, next.max_passenger_seats)),
                      ),
                    );
                  }
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none focus:border-[#3B82F6]"
              >
                {offerVehicles.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.make} {row.model} — {row.plate_number}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="rounded-xl bg-white px-4 py-3 text-sm font-bold text-slate-700">
              {selectedOfferVehicle?.make} {selectedOfferVehicle?.model} —{' '}
              {selectedOfferVehicle?.plate_number}
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-slate-700">
                المقاعد الفاضية
              </span>
              <input
                type="number"
                inputMode="numeric"
                dir="ltr"
                min={1}
                max={selectedOfferVehicle?.max_passenger_seats ?? 6}
                value={offerSeats}
                onChange={(event) => setOfferSeats(event.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-center outline-none focus:border-[#3B82F6]"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-slate-700">
                سعر المقعد (ج.م)
              </span>
              <input
                type="number"
                inputMode="decimal"
                dir="ltr"
                min={0}
                value={offerPrice}
                onChange={(event) => setOfferPrice(event.target.value)}
                placeholder="مثال: ٤٠"
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-center outline-none focus:border-[#3B82F6]"
              />
            </label>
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
            disabled={offering}
            className="w-full rounded-2xl bg-[#3B82F6] px-5 py-4 font-black text-white transition hover:bg-blue-600 disabled:opacity-60"
          >
            {offering ? 'بنعرض رحلتك…' : 'اعرض الرحلة وافتح اللوبي'}
          </button>
        </div>
      )}
    </section>
  ) : null;

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900"
    >
      <div className="mx-auto max-w-3xl">
        <nav
          aria-label="مراحل المشوار"
          className="mb-6 rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm"
        >
          <ol className="grid grid-cols-3 gap-2">
            {journeySteps.map((step) => (
              <li
                key={step.label}
                aria-current={step.current ? 'step' : undefined}
                className="flex flex-col items-center gap-2 text-center"
              >
                <span
                  aria-hidden="true"
                  className={`flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-black ${
                    step.completed
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : step.current
                        ? 'border-[#3B82F6] bg-blue-50 text-[#3B82F6] ring-4 ring-blue-50'
                        : 'border-slate-200 bg-slate-50 text-slate-400'
                  }`}
                >
                  {step.completed ? (
                    <Check className="h-5 w-5" strokeWidth={3} />
                  ) : (
                    step.number
                  )}
                </span>
                <span
                  className={`text-sm font-bold ${
                    step.completed
                      ? 'text-emerald-700'
                      : step.current
                        ? 'text-slate-900'
                        : 'text-slate-400'
                  }`}
                >
                  {step.label}
                </span>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-emerald-700">
              {requestStepComplete ? 'الخطوة ٢' : 'الخطوة ١'}
            </p>
            <h1 className="mt-1 text-3xl font-black">مشاوير على خطك</h1>
            <p className="mt-2 text-slate-600">
              {intent
                ? `بندوّر لك على أقرب طريق لـ ${intent.destination_label}`
                : showNoRequestState
                  ? 'ابدأ بطلب مشوارك عشان نشوف لك أقرب النتائج'
                  : 'بنجهّز أقرب المشاوير ليك'}
            </p>
          </div>
          {!showNoRequestState && (
            <button
              type="button"
              onClick={() => void loadMatches()}
              disabled={loading}
              className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-50"
            >
              تحديث
            </button>
          )}
        </div>

        {previewMode && !showNoRequestState && (
          <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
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

        {showNoRequestState ? (
          <section className="rounded-3xl border border-slate-200 bg-white px-5 py-12 text-center shadow-sm sm:px-10">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-blue-50 text-[#3B82F6]">
              <Compass
                className="h-10 w-10"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
            <h2 className="mt-6 text-2xl font-black">
              لسه مفيش طلب مشوار شغّال
            </h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-slate-600">
              ابدأ طلب جديد وحدّد وجهتك ومعادك، وبعدها هنقدر ندوّر لك على
              أقرب المشاوير على خطك.
            </p>
            <Link
              href="/commute/new"
              className="mx-auto mt-7 flex w-full max-w-sm items-center justify-center rounded-2xl bg-[#3B82F6] px-5 py-4 font-black text-white transition hover:bg-blue-600 focus:outline-none focus:ring-4 focus:ring-blue-100"
            >
              ابدأ مشوار جديد
            </Link>
            <div className="mt-5">
              <Link
                href="/home"
                className="inline-flex rounded-lg px-3 py-2 text-sm font-bold text-slate-600 transition hover:text-slate-900 focus:outline-none focus:ring-4 focus:ring-slate-100"
              >
                ارجع للرئيسية
              </Link>
            </div>
          </section>
        ) : loading ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-emerald-100 border-t-emerald-600" />
            <p className="font-bold">بنلف على المشاوير القريبة منك…</p>
          </div>
        ) : matches.length > 0 ? (
          <div className="space-y-4">
            {driverOffer}
            {matches.map((match, matchIndex) => {
              const percentage = matchPercentage(match.score);
              const seats = Number(match.seats_available);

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
                  className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-blue-200 sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span
                        className={`inline-flex rounded-full px-3 py-1 text-xs font-black ${
                          match.trip_mode === 'driver_carpool'
                            ? 'bg-blue-50 text-blue-800'
                            : 'bg-violet-50 text-violet-800'
                        }`}
                      >
                        {match.trip_mode === 'driver_carpool'
                          ? 'عربية مع سوّاق'
                          : 'تقسيم مشوار'}
                      </span>
                      <h2 className="mt-3 text-xl font-black">
                        {match.destination_label}
                      </h2>
                    </div>
                    <div className="rounded-2xl bg-emerald-50 px-4 py-2 text-center">
                      <div className="text-xl font-black text-emerald-700">
                        {percentage}%
                      </div>
                      <div className="text-xs font-bold text-emerald-800">
                        نسبة تطابق
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex gap-3">
                    <div className="flex flex-col items-center pt-1.5" aria-hidden="true">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#3B82F6]" />
                      <span className="my-1 w-px flex-1 border-r border-dashed border-slate-300" />
                      <span className="h-2.5 w-2.5 rounded-full bg-[#8B5CF6]" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-3.5">
                      <p className="text-sm font-bold leading-6">
                        من جامعة هليوبوليس
                        <span className="block text-xs font-semibold text-slate-500">
                          التحرك {formatDeparture(match.departure_window_start)}
                        </span>
                      </p>
                      <p className="text-sm font-bold leading-6">
                        إلى {match.destination_label}
                        <span className="block text-xs font-semibold text-slate-500">
                          {seats < 1
                            ? 'المشوار اتملى'
                            : seats === 1
                              ? 'متاح مكان واحد بس'
                              : `متاح ${seats} أماكن`}
                        </span>
                      </p>
                    </div>
                    {seats > 0 ? (
                      <span className="h-fit shrink-0 rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-800">
                        متاح {seats === 1 ? 'مكان' : `${seats} أماكن`}
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-5 flex items-center gap-3 border-t border-slate-100 pt-4">
                    <div className="shrink-0">
                      <p className="text-xs font-semibold text-slate-500">سعر المقعد</p>
                      <p className="mt-0.5 text-xl font-black text-[#2563EB]">
                        {match.price_per_seat_egp == null
                          ? 'بعد المشوار'
                          : `${Number(match.price_per_seat_egp)} ج.م`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void reserveSeat(match)}
                      disabled={reservingId !== null || seats < 1}
                      className="tap flex-1 rounded-2xl bg-[#3B82F6] px-5 py-3.5 font-black text-white shadow-sm shadow-blue-600/25 transition hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {reservingId === match.trip_id
                        ? 'بنحجز مكانك…'
                        : seats < 1
                          ? 'المشوار اتملى'
                          : 'احجز كرسي'}
                    </button>
                  </div>
                </motion.article>
              );
            })}
            <div className="pt-2 text-center">
              <p className="text-sm font-semibold text-slate-500">
                مش لاقي اللي يناسبك بالظبط؟
              </p>
              <button
                type="button"
                onClick={() => void startSplitLobby()}
                disabled={startingLobby}
                className="tap mt-3 w-full max-w-md rounded-2xl border-2 border-emerald-600 bg-white px-5 py-3.5 font-black text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-60"
              >
                {startingLobby ? 'بنجهّز اللوبي…' : 'ابدأ لوبي تقسيم جديد والناس تنضم ليك'}
              </button>
            </div>
          </div>
        ) : intent ? (
          <section className="rounded-3xl border border-slate-200 bg-white px-5 py-10 text-center shadow-sm sm:px-10">
            <div className="relative mx-auto flex h-44 w-44 items-center justify-center overflow-hidden rounded-full bg-emerald-50">
              <div className="absolute h-28 w-28 animate-ping rounded-full border border-emerald-300" />
              <div className="absolute h-20 w-20 rounded-full border border-emerald-200" />
              <div className="absolute h-36 w-36 rounded-full border border-emerald-200" />
              <div className="relative flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg">
                <Radar className="h-7 w-7" aria-hidden="true" />
              </div>
            </div>
            <h2 className="mt-6 text-2xl font-black">لسه مفيش مشوار مناسب</h2>
            <p className="mx-auto mt-3 max-w-md leading-7 text-slate-600">
              الرادار شغّال، وممكن حد يظهر على خطك في أي لحظة. ولو مستعجل،
              افتح لوبي تقسيم جديد والناس تنضم ليك.
            </p>
            {driverOffer}
            <button
              type="button"
              onClick={() => void startSplitLobby()}
              disabled={startingLobby}
              className="mt-6 w-full max-w-md rounded-2xl bg-emerald-600 px-5 py-4 font-black text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {startingLobby ? 'بنجهّز اللوبي…' : 'ابدأ لوبي تقسيم جديد'}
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
          className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-700"
        >
          <p className="font-bold">بنجهّز نتائجك…</p>
        </main>
      }
    >
      <MatchesContent />
    </Suspense>
  );
}

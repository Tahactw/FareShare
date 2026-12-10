'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getDb, getSessionUser } from '@/lib/backend';
import type {
  MeetupPoint,
  Trip,
  TripMessage,
  TripParticipant,
  UserProfile,
} from '@/lib/backend';

const QUICK_CHIPS = ['أنا جاي في الطريق', 'فاضل ٥ دقايق', 'أنا عند البوابة'] as const;

type ProfileRow = Pick<UserProfile, 'full_name' | 'faculty' | 'rating_avg'>;

type ParticipantRow = TripParticipant & {
  user_profiles?: ProfileRow | ProfileRow[] | null;
};

type MessageRow = TripMessage;

type VehicleRow = {
  make: string | null;
  model: string | null;
  color: string | null;
  plate_number: string | null;
};

type MockLobby = {
  trip: Trip;
  participants: ParticipantRow[];
  messages: MessageRow[];
  meetup: MeetupPoint;
  vehicle: VehicleRow;
};

const numberFormatter = new Intl.NumberFormat('ar-EG', {
  maximumFractionDigits: 1,
});

const timeFormatter = new Intl.DateTimeFormat('ar-EG', {
  hour: 'numeric',
  minute: '2-digit',
});

const dateFormatter = new Intl.DateTimeFormat('ar-EG', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

function asNumber(value: unknown, fallback = 0): number {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;

  return Number.isFinite(parsed) ? parsed : fallback;
}

function validDate(value: unknown): Date | null {
  const text = asText(value);
  if (!text) return null;

  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

function formatTime(value: unknown): string {
  const date = validDate(value);
  return date ? timeFormatter.format(date) : 'لسه بيتحدد';
}

function formatDepartureWindow(start: unknown, end: unknown): string {
  const startDate = validDate(start);
  if (!startDate) return 'ميعاد التحرك لسه بيتحدد';

  const endDate = validDate(end);
  return `${dateFormatter.format(startDate)}، من ${timeFormatter.format(startDate)}${
    endDate ? ` لحد ${timeFormatter.format(endDate)}` : ''
  }`;
}

function toArabicDigits(value: string): string {
  const digits = '٠١٢٣٤٥٦٧٨٩';
  return value.replace(/\d/g, (digit) => digits[Number(digit)] ?? digit);
}

function countdownText(start: unknown, now: number): string {
  const date = validDate(start);
  if (!date || now === 0) return 'بنجهز العداد…';

  const difference = date.getTime() - now;
  if (difference <= 0) return 'وقت التحرك وصل — يلا نتجمع';

  const totalSeconds = Math.floor(difference / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return toArabicDigits(
    [hours, minutes, seconds]
      .map((part) => String(part).padStart(2, '0'))
      .join(':'),
  );
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    matching: 'بنلمّ الركاب',
    locked: 'الحجز اتقفل',
    boarding: 'التجمع بدأ',
    in_progress: 'الرحلة شغالة',
    completed: 'الرحلة خلصت',
    cancelled: 'الرحلة اتلغت',
  };

  return labels[status] ?? 'الرحلة مفتوحة';
}

function statusClasses(status: string): string {
  if (status === 'boarding' || status === 'in_progress') {
    return 'bg-blue-50 text-blue-700 ring-blue-200';
  }
  if (status === 'locked') {
    return 'bg-amber-50 text-amber-800 ring-amber-200';
  }
  if (status === 'completed') {
    return 'bg-slate-100 text-slate-700 ring-slate-200';
  }
  if (status === 'cancelled') {
    return 'bg-red-50 text-red-700 ring-red-200';
  }
  return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
}

function participantProfile(participant: unknown): Record<string, unknown> {
  const row = asRecord(participant);
  const relation = row.user_profiles ?? row.user_profile;

  if (Array.isArray(relation)) return asRecord(relation[0]);
  return asRecord(relation);
}

function participantSeats(participant: unknown): number {
  const row = asRecord(participant);
  const seats = asNumber(
    row.seats_reserved ?? row.seats ?? row.seat_count,
    1,
  );
  return Math.max(1, Math.round(seats));
}

function makeLocalMessage(
  tripId: string,
  senderId: string,
  messageType: 'text' | 'quick_status' | 'system',
  body: string,
): MessageRow {
  return {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    trip_id: tripId,
    sender_id: senderId,
    message_type: messageType,
    body,
    created_at: new Date().toISOString(),
  } as unknown as MessageRow;
}

function createMockLobby(id: string): MockLobby {
  const tripId = id || 'preview-trip';
  const now = Date.now();

  return {
    trip: {
      id: tripId,
      campus_id: 'preview-campus',
      creator_id: 'preview-host',
      trip_mode: 'driver_carpool',
      vehicle_id: 'preview-vehicle',
      meetup_point_id: 'preview-meetup',
      destination_label: 'مدينة نصر — الحي السابع',
      destination_point: null,
      departure_window_start: new Date(now + 18 * 60 * 1000).toISOString(),
      departure_window_end: new Date(now + 28 * 60 * 1000).toISOString(),
      max_wait_minutes: 10,
      total_seats: 4,
      seats_available: 2,
      gender_policy: 'mixed',
      price_per_seat_egp: 35,
      estimated_total_fare_egp: 140,
      actual_total_fare_egp: null,
      status: 'matching',
      boarding_pin: null,
      share_token: 'preview',
    } as unknown as Trip,
    participants: [
      {
        id: 'preview-participant-1',
        trip_id: tripId,
        user_id: 'preview-host',
        seats_reserved: 1,
        joined_at: new Date(now - 12 * 60 * 1000).toISOString(),
        user_profiles: {
          full_name: 'كريم سامح',
          faculty: 'هندسة',
          rating_avg: 4.9,
        },
      },
      {
        id: 'preview-participant-2',
        trip_id: tripId,
        user_id: 'preview-rider',
        seats_reserved: 1,
        joined_at: new Date(now - 7 * 60 * 1000).toISOString(),
        user_profiles: {
          full_name: 'مريم أحمد',
          faculty: 'تجارة',
          rating_avg: 4.8,
        },
      },
    ] as unknown as ParticipantRow[],
    messages: [
      {
        id: 'preview-message-1',
        trip_id: tripId,
        sender_id: 'preview-host',
        message_type: 'system',
        body: 'الرحلة اتفتحت ولسه بنلمّ الركاب.',
        created_at: new Date(now - 11 * 60 * 1000).toISOString(),
      },
      {
        id: 'preview-message-2',
        trip_id: tripId,
        sender_id: 'preview-host',
        message_type: 'text',
        body: 'هستنى جنب كشك الأمن، ومتقلقوش هبعت لما أتحرك من البيت.',
        created_at: new Date(now - 6 * 60 * 1000).toISOString(),
      },
      {
        id: 'preview-message-3',
        trip_id: tripId,
        sender_id: 'preview-rider',
        message_type: 'quick_status',
        body: 'أنا جاي في الطريق',
        created_at: new Date(now - 2 * 60 * 1000).toISOString(),
      },
    ] as unknown as MessageRow[],
    meetup: {
      id: 'preview-meetup',
      campus_id: 'preview-campus',
      name: 'البوابة الرئيسية',
      landmark_hint: 'جنب كشك الأمن، ناحية موقف الميكروباص',
    } as unknown as MeetupPoint,
    vehicle: {
      make: 'هيونداي',
      model: 'إلنترا',
      color: 'فضي',
      plate_number: 'س ط أ ٤٢٧٥',
    },
  };
}

function PageHeader() {
  return (
    <header className="border-b border-slate-200/80 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <Link href="/home" className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-600 text-lg font-black text-white shadow-sm">
            ف
          </span>
          <span>
            <span className="block text-base font-extrabold tracking-tight text-slate-950">
              FareShare
            </span>
            <span className="block text-xs text-slate-500">مشوارنا أرخص لما نتقسم</span>
          </span>
        </Link>

        <Link
          href="/trips/mine"
          className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-950"
        >
          <span aria-hidden="true" className="ml-1">→</span>
          رجوع للرحلات
        </Link>
      </div>
    </header>
  );
}

function PreviewNotice() {
  return (
    <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
      <span className="font-bold">إنت في وضع المعاينة.</span>{' '}
      مفيش اتصال بقاعدة البيانات دلوقتي، فبنعرض بيانات تجريبية. أي رسالة أو تغيير
      هتعمله هيفضل هنا بس ومش هيتحفظ على السيرفر.
    </div>
  );
}

export default function TripLobbyPage() {
  const params = useParams<{ id?: string | string[] }>();
  const router = useRouter();
  const routeId = Array.isArray(params.id)
    ? (params.id[0] ?? '')
    : (params.id ?? '');

  const [db] = useState(() => getDb());
  const isPreview = db === null;

  const [trip, setTrip] = useState<Trip | null>(null);
  const [participants, setParticipants] = useState<ParticipantRow[]>([]);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [meetup, setMeetup] = useState<MeetupPoint | null>(null);
  const [vehicle, setVehicle] = useState<VehicleRow | null>(null);

  const [loading, setLoading] = useState(!isPreview);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Round 20: creator cancel + rider leave (two-tap confirm, no RPC for
  // cancel — trips_update_creator allows it; leave goes through the
  // cancel_trip_reservation RPC because only it can restore seats).
  const [cancelArmed, setCancelArmed] = useState(false);
  const [leaveArmed, setLeaveArmed] = useState(false);
  const [leavePending, setLeavePending] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const [currentUserId, setCurrentUserId] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [meetupPickerOpen, setMeetupPickerOpen] = useState(false);
  const [meetupOptions, setMeetupOptions] = useState<
    Array<{ id: string; name: string; landmark_hint: string }>
  >([]);
  const [meetupSaving, setMeetupSaving] = useState(false);
  const [meetupMsg, setMeetupMsg] = useState<string | null>(null);
  const [blockedIds, setBlockedIds] = useState<ReadonlySet<string>>(new Set());
  const [blockPendingId, setBlockPendingId] = useState<string | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);

  const fetchingRef = useRef(false);
  const mountedRef = useRef(true);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const updateClock = () => setNow(Date.now());
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Who am I, and who have I already blocked? (Block writes go to user_blocks;
  // RLS allows insert/delete of my own rows only. Blocked users are excluded
  // from future matches by find_matching_trips.)
  useEffect(() => {
    if (!db) return;
    let active = true;

    (async () => {
      try {
        // Round 16: the user lives at data.session.user — the old
        // data.user read always returned '', which hid the block toggles
        // and broke chat attribution for everyone.
        const sessionUser = await getSessionUser();
        const uid = sessionUser?.id ?? '';
        if (!active) return;
        setCurrentUserId(uid);
        if (!uid) return;
        const { data, error } = await db
          .from('user_blocks')
          .select('blocked_id')
          .eq('blocker_id', uid);
        if (!active || error) return;
        setBlockedIds(
          new Set(
            ((data ?? []) as Array<{ blocked_id?: string }>)
              .map((row) => row.blocked_id ?? '')
              .filter(Boolean),
          ),
        );
      } catch {
        // Blocking is best-effort; the list just renders without toggles.
      }
    })();

    return () => {
      active = false;
    };
  }, [db]);

  async function toggleBlock(targetUserId: string) {
    if (
      !db ||
      !currentUserId ||
      !targetUserId ||
      targetUserId === currentUserId ||
      blockPendingId
    ) {
      return;
    }

    setBlockPendingId(targetUserId);
    setBlockError(null);

    try {
      if (blockedIds.has(targetUserId)) {
        const { data, error } = await db
          .from('user_blocks')
          .delete()
          .eq('blocker_id', currentUserId)
          .eq('blocked_id', targetUserId)
          .select('blocker_id');
        if (error) throw error;
        // PostgREST delete returns no error on 0 rows: without this check
        // the toggle looked successful while the block could still be active
        // server-side, and the chat filter would show their messages again.
        if (!data || data.length === 0) {
          throw new Error('unblock matched 0 rows');
        }
        setBlockedIds((current) => {
          const next = new Set(current);
          next.delete(targetUserId);
          return next;
        });
      } else {
        const { error } = await db.from('user_blocks').insert({
          blocker_id: currentUserId,
          blocked_id: targetUserId,
        });
        if (error) throw error;
        setBlockedIds((current) => new Set(current).add(targetUserId));
      }
    } catch (caughtError) {
      const errorObject =
        typeof caughtError === 'object' && caughtError !== null
          ? (caughtError as { code?: unknown; message?: unknown })
          : null;
      const errorCode =
        typeof errorObject?.code === 'string' ? errorObject.code : '';
      const errorMessage =
        typeof errorObject?.message === 'string' ? errorObject.message : '';
      // سباق تبويبين: لو نفس الحظر اتعمل من تبويب/جهاز تاني في نفس اللحظة،
      // الإدراج التاني يصطدم بالمفتاح المركب (blocker_id, blocked_id).
      // Data API يعرض الانتهاك بـ WRITE_CONFLICT (بلا SQLSTATE 23505)، وكائن
      // الخطأ الخام ليس Error instance فلا تقرأ الرسالة عبر instanceof.
      // نعتبره «محظور بالفعل» بدل رسالة فشل كاذبة، ونحدّث الحالة المحلية.
      if (
        errorCode === '23505' ||
        errorCode === 'WRITE_CONFLICT' ||
        /duplicate|unique|conflict/i.test(errorMessage)
      ) {
        setBlockedIds((current) => new Set(current).add(targetUserId));
      } else {
        setBlockError('معرفناش نحدّث الحظر دلوقتي. جرّب تاني.');
      }
    } finally {
      setBlockPendingId(null);
    }
  }

  const fetchLobby = useCallback(
    async (showLoading = false) => {
      if (!db || !routeId || fetchingRef.current) return;

      fetchingRef.current = true;
      if (showLoading) setLoading(true);

      try {
        const [tripResponse, participantsResponse, messagesResponse] =
          await Promise.all([
            db.from('trips').select('*').eq('id', routeId).single(),
            db
              .from('trip_participants')
              .select('*, user_profiles(full_name, faculty, rating_avg)')
              .eq('trip_id', routeId)
              .order('user_id', { ascending: true }),
            db
              .from('trip_messages')
              .select('*')
              .eq('trip_id', routeId)
              .order('created_at', { ascending: true }),
          ]);

        if (tripResponse.error) throw tripResponse.error;
        if (participantsResponse.error) throw participantsResponse.error;
        if (messagesResponse.error) throw messagesResponse.error;
        if (!tripResponse.data) throw new Error('Trip not found');

        const nextTrip = tripResponse.data as unknown as Trip;
        const tripRow = asRecord(nextTrip);
        const meetupPointId = asText(tripRow.meetup_point_id);
        const vehicleId = asText(tripRow.vehicle_id);
        const shouldLoadVehicle =
          tripRow.trip_mode === 'driver_carpool' && vehicleId !== '';

        const [meetupResponse, vehicleResponse] = await Promise.all([
          meetupPointId
            ? db
                .from('campus_meetup_points')
                .select('id, campus_id, name, landmark_hint')
                .eq('id', meetupPointId)
                .maybeSingle()
            : Promise.resolve(null),
          shouldLoadVehicle
            ? db
                .from('vehicles')
                .select('make, model, color, plate_number')
                .eq('id', vehicleId)
                .maybeSingle()
            : Promise.resolve(null),
        ]);

        if (!mountedRef.current) return;

        setTrip(nextTrip);
        setParticipants(
          (participantsResponse.data ?? []) as unknown as ParticipantRow[],
        );
        setMessages((messagesResponse.data ?? []) as unknown as MessageRow[]);
        setMeetup(
          meetupResponse && !meetupResponse.error && meetupResponse.data
            ? (meetupResponse.data as unknown as MeetupPoint)
            : null,
        );
        setVehicle(
          vehicleResponse && !vehicleResponse.error && vehicleResponse.data
            ? (vehicleResponse.data as unknown as VehicleRow)
            : null,
        );
        setError(null);
      } catch {
        if (mountedRef.current) {
          setError(
            'مش قادرين نحدّث بيانات الرحلة دلوقتي. بنعرض آخر بيانات وصلتنا وهنحاول تاني تلقائيًا.',
          );
        }
      } finally {
        fetchingRef.current = false;
        if (mountedRef.current) setLoading(false);
      }
    },
    [db, routeId],
  );

  useEffect(() => {
    if (!isPreview) return;

    const mock = createMockLobby(routeId);
    setTrip(mock.trip);
    setParticipants(mock.participants);
    setMessages(mock.messages);
    setMeetup(mock.meetup);
    setVehicle(mock.vehicle);
    setError(null);
    setLoading(false);
  }, [isPreview, routeId]);

  useEffect(() => {
    if (isPreview) return;

    if (!routeId) {
      setLoading(false);
      setError('لينك الرحلة مش واضح. ارجع لقائمة الرحلات وجرب تاني.');
      return;
    }

    void fetchLobby(true);

    const pollTimer = window.setInterval(() => {
      void fetchLobby(false);
    }, 2000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void fetchLobby(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [fetchLobby, isPreview, routeId]);

  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container) return;

    container.scrollTo({
      top: container.scrollHeight,
      behavior: messages.length > 1 ? 'smooth' : 'auto',
    });
  }, [messages.length]);

  async function handleJoinTrip() {
    if (!db || joining || !routeId) return;
    setJoining(true);
    setJoinError(null);
    try {
      // Joining straight from the trip page (e.g. arriving from a /home
      // card): no commute intent is required — reserve_trip_seat accepts
      // a null intent and enforces verification + seat availability.
      const tripRowNow = trip ? asRecord(trip) : {};
      const { error } = await db.rpc('reserve_trip_seat', {
        p_trip_id: routeId,
        p_seats: 1,
        p_intent_id: null,
        p_dropoff_label: asText(tripRowNow.destination_label) || null,
      });
      if (error) throw error;
      await fetchLobby(false);
    } catch (e) {
      // أخطاء PostgREST بتترمي ككائن خام مش Error، فبنقرأ الرسالة منه مباشرة.
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      setJoinError(
        /not verified|temporarily restricted/i.test(message)
          ? 'لازم توثّق حسابك الأول عشان تنضم لرحلة.'
          : /no longer accepting|Insufficient seats/i.test(message)
            ? 'الرحلة دي اكتملت أو قفلت خلاص.'
            : /departure window has ended/i.test(message)
              ? 'وقت حجز المشوار ده خلص.'
            : 'معرفناش نضمّك للرحلة دلوقتي. جرّب تاني.',
      );
    } finally {
      setJoining(false);
    }
  }

  async function openMeetupPicker() {
    if (!db || !trip) return;
    setMeetupMsg(null);
    const campusId = asText(asRecord(trip).campus_id);
    const { data, error } = await db
      .from('campus_meetup_points')
      .select('id, name, landmark_hint')
      .eq('campus_id', campusId);
    if (error || !data) {
      setMeetupMsg('معرفناش نحمّل نقاط التجمع. جرّب تاني.');
      return;
    }
    setMeetupOptions(
      data as unknown as Array<{ id: string; name: string; landmark_hint: string }>,
    );
    setMeetupPickerOpen(true);
  }

  async function saveMeetupPoint(pointId: string) {
    if (!db || meetupSaving || !routeId) return;
    setMeetupSaving(true);
    setMeetupMsg(null);
    try {
      // Verify a row actually changed — a bare update hides 0-row failures.
      const { data, error } = await db
        .from('trips')
        .update({ meetup_point_id: pointId })
        .eq('id', routeId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('no row updated');
      setMeetupPickerOpen(false);
      setMeetupMsg('نقطة التجمع اتحدّثت — الكل هيشوف التغيير هنا.');
      await fetchLobby(false);
    } catch {
      setMeetupMsg('معرفناش نغيّر نقطة التجمع. جرّب تاني.');
    } finally {
      setMeetupSaving(false);
    }
  }

  async function sendMessage(
    body: string,
    messageType: 'text' | 'quick_status',
  ) {
    const cleanBody = body.trim();
    if (!cleanBody || !trip || sending) return;

    const tripRow = asRecord(trip);
    const currentTripId = asText(tripRow.id) || routeId;
    // Round 16: the sender is the CURRENT user, not the trip creator.
    // The old code sent creator_id, which RLS rejects for every other
    // participant (sender_id must equal the signed-in user), so no rider
    // could ever post in the lobby chat.
    const senderId = currentUserId || (isPreview ? 'preview-user' : '');

    if (!senderId) {
      setChatError('مش قادرين نحدد مين بيبعت الرسالة. حدّث الصفحة وجرب تاني.');
      return;
    }

    setSending(true);
    setChatError(null);

    try {
      if (isPreview || !db) {
        setMessages((current) => [
          ...current,
          makeLocalMessage(currentTripId, senderId, messageType, cleanBody),
        ]);
      } else {
        const { error: insertError } = await db.from('trip_messages').insert({
          trip_id: currentTripId,
          sender_id: senderId,
          message_type: messageType,
          body: cleanBody,
        });

        if (insertError) throw insertError;
        await fetchLobby(false);
      }

      if (messageType === 'text') setDraft('');
    } catch (e) {
      // أخطاء PostgREST بتترمي ككائن خام مش Error، فبنقرأ الـcode والرسالة
      // منه مباشرة. trip_messages مفيهاش UNIQUE غير الـPK id، فـWRITE_CONFLICT
      // هنا مبيجيش من تكرار — الـData API بيطوي فيه رفض RLS
      // (trip_messages_insert_active_participant: الـsender لازم يكون مشارك
      // نشط) وفشل الـFK؛ والسبب المتاح هو إني مبقتش مشارك نشط (زي الخروج
      // من تاب تاني جوه نافذة الـpoll) — وإعادة المحاولة مستحيلة طول ما أنا
      // مش مشارك، فبنحدّث حالة اللوبي عشان الصندوق يتقفل بدل ما يفضل شكله
      // شغال (fetchLobby مش بيمسح chatError).
      const code =
        typeof e === "object" &&
        e !== null &&
        "code" in e &&
        typeof (e as { code?: unknown }).code === "string"
          ? (e as { code: string }).code
          : undefined;
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      if (code === "WRITE_CONFLICT") {
        setChatError(
          'مبقتش مشارك نشط في الرحلة دي، فمش هينفع تبعت رسائل. حدّثنا حالة الرحلة.',
        );
        void fetchLobby(false);
      } else if (/fetch|network|failed to fetch/i.test(message)) {
        setChatError('الرسالة ماتبعتتش. اتأكد من النت وجرب تاني.');
      } else {
        setChatError('الرسالة ماتبعتتش. جرّب تاني.');
      }
    } finally {
      setSending(false);
    }
  }

  // Round 17: the owner controls used to stop at boarding — there was no
  // way to move a trip to in_progress or completed, so trips got stuck in
  // boarding (the meetup auto-start is RLS-blocked for non-creators) and
  // trips/mine never showed anything as past.
  async function advanceTripStatus(
    nextStatus: 'locked' | 'boarding' | 'in_progress' | 'completed',
  ) {
    if (!trip || actionPending) return;

    const tripRow = asRecord(trip);
    const currentStatus = asText(tripRow.status);
    const currentTripId = asText(tripRow.id) || routeId;
    const creatorId = asText(tripRow.creator_id) || 'preview-host';

    const validTransition =
      (currentStatus === 'matching' && nextStatus === 'locked') ||
      (currentStatus === 'locked' && nextStatus === 'boarding') ||
      (currentStatus === 'boarding' && nextStatus === 'in_progress') ||
      (currentStatus === 'in_progress' && nextStatus === 'completed');

    if (!validTransition) return;

    setActionPending(true);
    setActionError(null);

    try {
      if (isPreview || !db) {
        setTrip(
          (current) =>
            ({
              ...asRecord(current),
              status: nextStatus,
            }) as unknown as Trip,
        );

        setMessages((current) => [
          ...current,
          makeLocalMessage(
            currentTripId,
            creatorId,
            'system',
            nextStatus === 'locked'
              ? 'صاحب الرحلة قفل الحجز. يلا نجهز للتجمع.'
              : nextStatus === 'boarding'
                ? 'التجمع بدأ. كل واحد يبعت مكانه لما يوصل.'
                : nextStatus === 'in_progress'
                  ? 'الرحلة بدأت. بالتوفيق للجميع.'
                  : 'الرحلة خلصت. شكرًا ليكم!',
          ),
        ]);
      } else {
        // Round 19: verify the row actually changed — a bare update
        // returns no error when RLS matches zero rows (e.g. the status
        // moved in another tab), which used to show false success.
        const { data: updatedRows, error: updateError } = await db
          .from('trips')
          .update({ status: nextStatus })
          .eq('id', currentTripId)
          .eq('status', currentStatus)
          .select('id');

        if (updateError) throw updateError;
        if (!updatedRows || updatedRows.length !== 1) {
          throw new Error('status did not change');
        }

        // Round 19: announce the transition in the real lobby chat. The
        // system message used to exist only in preview mode, so riders
        // never saw "الحجز اتقفل / الرحلة بدأت" in the chat. Best-effort:
        // the status change itself must stand even if the message insert
        // fails (the creator is a 'confirmed' participant, so RLS allows
        // it under trip_messages_insert_active_participant).
        const statusMessage =
          nextStatus === 'locked'
            ? 'صاحب الرحلة قفل الحجز. يلا نجهز للتجمع.'
            : nextStatus === 'boarding'
              ? 'التجمع بدأ. كل واحد يبعت مكانه لما يوصل.'
              : nextStatus === 'in_progress'
                ? 'الرحلة بدأت. بالتوفيق للجميع.'
                : 'الرحلة خلصت. شكرًا ليكم!';
        if (currentUserId) {
          try {
            await db.from('trip_messages').insert({
              trip_id: currentTripId,
              sender_id: currentUserId,
              message_type: 'system',
              body: statusMessage,
            });
          } catch {
            // Chat announcement is a nicety; the transition already landed.
          }
        }

        setTrip(
          (current) =>
            ({
              ...asRecord(current),
              status: nextStatus,
            }) as unknown as Trip,
        );
        await fetchLobby(false);
      }
    } catch {
      setActionError('التغيير متحفظش. ممكن تكون الحالة اتغيرت، حدّث وحاول تاني.');
    } finally {
      setActionPending(false);
    }
  }

  // Round 20: the creator had no way to cancel a trip — a changed plan
  // left a "matching" trip visible on /home until its window ended, and
  // riders kept waiting. Cancel is allowed while matching/locked only;
  // once boarding starts people are already at the meetup point.
  // Direct update: trips_update_creator RLS allows it, 'cancelled' is a
  // valid CHECK value. Same 0-row guard as advanceTripStatus.
  async function cancelTrip() {
    if (!trip || actionPending) return;

    const tripRow = asRecord(trip);
    const currentStatus = asText(tripRow.status);
    const currentTripId = asText(tripRow.id) || routeId;

    if (currentStatus !== 'matching' && currentStatus !== 'locked') return;

    setActionPending(true);
    setActionError(null);

    try {
      if (isPreview || !db) {
        setTrip(
          (current) =>
            ({ ...asRecord(current), status: 'cancelled' }) as unknown as Trip,
        );
        setMessages((current) => [
          ...current,
          makeLocalMessage(
            currentTripId,
            asText(tripRow.creator_id) || 'preview-host',
            'system',
            'صاحب الرحلة لغى الرحلة.',
          ),
        ]);
      } else {
        const { data: updatedRows, error: updateError } = await db
          .from('trips')
          .update({ status: 'cancelled' })
          .eq('id', currentTripId)
          .eq('status', currentStatus)
          .select('id');

        if (updateError) throw updateError;
        if (!updatedRows || updatedRows.length !== 1) {
          throw new Error('status did not change');
        }

        if (currentUserId) {
          try {
            await db.from('trip_messages').insert({
              trip_id: currentTripId,
              sender_id: currentUserId,
              message_type: 'system',
              body: 'صاحب الرحلة لغى الرحلة.',
            });
          } catch {
            // Chat announcement is a nicety; the cancellation stands.
          }
        }

        setTrip(
          (current) =>
            ({ ...asRecord(current), status: 'cancelled' }) as unknown as Trip,
        );
        await fetchLobby(false);
      }
    } catch {
      setActionError('الإلغاء متحفظش. ممكن تكون الحالة اتغيرت، حدّث وحاول تاني.');
    } finally {
      setActionPending(false);
      setCancelArmed(false);
    }
  }

  // Round 20: a rider who changes plans had no way out — the seat stayed
  // reserved (and counted) forever. The RPC restores the seat while the
  // trip is still matching and re-opens the rider's intent for matching.
  async function leaveTrip() {
    if (!trip || leavePending || !db) return;

    const tripRow = asRecord(trip);
    const currentTripId = asText(tripRow.id) || routeId;

    setLeavePending(true);
    setLeaveError(null);

    try {
      const { error: rpcError } = await db.rpc('cancel_trip_reservation', {
        p_trip_id: currentTripId,
      });

      if (rpcError) throw rpcError;

      router.push('/trips/mine');
    } catch (e) {
      // أخطاء PostgREST بتترمي ككائن خام مش Error، فبنقرأ الرسالة منه مباشرة.
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      setLeaveError(
        /Trip can no longer be left/i.test(message)
          ? 'الرحلة دي بدأت خلاص، مينفعش تلغي حجزك دلوقتي.'
          : /No active reservation found/i.test(message)
            ? 'حجزك في الرحلة دي ملغي أصلًا.'
            : /Trip not found/i.test(message)
              ? 'الرحلة دي مش موجودة خلاص.'
              : /Unauthorized/i.test(message)
                ? 'انتهت جلستك. سجّل دخول من الأول وجرّب تاني.'
                : 'معرفناش نلغي حجزك دلوقتي. جرّب تاني.',
      );
      setLeaveArmed(false);
    } finally {
      setLeavePending(false);
    }
  }

  // Hide messages from users I blocked — from my view only. Blocking does
  // not remove them for others or stop them sending (server-side
  // enforcement is out of scope); system announcements always stay visible.
  const visibleMessages = messages.filter((message) => {
    const row = asRecord(message);
    const messageType = asText(row.message_type) || 'text';
    const senderId = asText(row.sender_id);
    return messageType === 'system' || !blockedIds.has(senderId);
  });

  if (!trip) {
    return (
      <main dir="rtl" className="min-h-screen bg-[#f6f8f5] text-slate-900">
        <PageHeader />
        <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
          {isPreview && <PreviewNotice />}

          {loading ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
              <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-emerald-100 border-t-emerald-600" />
              <h1 className="text-lg font-bold">بنجهز لوبي الرحلة…</h1>
              <p className="mt-2 text-sm text-slate-500">
                بنجيب الكراسي والركاب وآخر الرسايل.
              </p>
            </div>
          ) : (
            <div className="rounded-3xl border border-red-100 bg-white p-8 text-center shadow-sm">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-xl text-red-600">
                !
              </div>
              <h1 className="text-xl font-extrabold">الرحلة مش ظاهرة قدامنا</h1>
              <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">
                {error ?? 'ممكن الرحلة تكون اتلغت أو اللينك مش صح.'}
              </p>
              {routeId && !isPreview && (
                <button
                  type="button"
                  onClick={() => void fetchLobby(true)}
                  className="mt-6 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
                >
                  حاول تاني
                </button>
              )}
            </div>
          )}
        </div>
      </main>
    );
  }

  const tripRow = asRecord(trip);
  const meetupRow = asRecord(meetup);

  const status = asText(tripRow.status) || 'matching';
  const tripMode = asText(tripRow.trip_mode);
  const isDriverCarpool = tripMode === 'driver_carpool';
  const destination = asText(tripRow.destination_label) || 'الوجهة لسه بتتحدد';
  const meetupName = asText(meetupRow.name) || 'نقطة التجمع لسه بتتحدد';
  const meetupHint = asText(meetupRow.landmark_hint);
  const creatorId = asText(tripRow.creator_id);
  // Round 16: the trip-owner controls (lock / start boarding) are only
  // usable by the creator (trips_update_creator RLS). In preview mode
  // there is no signed-in user, so the section still shows there.
  const isCreator =
    isPreview || (currentUserId !== '' && currentUserId === creatorId);

  // Round 20: a rider who left (status 'cancelled') must stop counting as
  // a rider, stop showing in the roster, and stop being able to chat —
  // the RLS chat policy already rejects their inserts, but the box used to
  // look usable and fail on send. The full participants array is kept for
  // chat sender-name lookups (a departed rider's old messages still need
  // a name); only the roster/counts use the active subset.
  const isActiveParticipantRow = (participant: ParticipantRow) =>
    !['cancelled', 'canceled', 'declined', 'left'].includes(
      asText(asRecord(participant).status),
    );
  const activeParticipants = participants.filter(isActiveParticipantRow);
  const ownParticipant =
    currentUserId !== ''
      ? participants.find(
          (participant) =>
            asText(asRecord(participant).user_id) === currentUserId,
        ) ?? null
      : null;
  const ownActiveParticipant =
    ownParticipant && isActiveParticipantRow(ownParticipant)
      ? ownParticipant
      : null;
  const canChat =
    isPreview ||
    (currentUserId !== '' && ownActiveParticipant !== null);
  // Round 20: leave is for riders only, while the trip can still change
  // (matching/locked). The creator cancels instead (button below).
  const canLeave =
    !isPreview &&
    !isCreator &&
    ownActiveParticipant !== null &&
    (status === 'matching' || status === 'locked');
  const boardingPin = asText(tripRow.boarding_pin);

  const departureStart = tripRow.departure_window_start;
  const departureDate = validDate(departureStart);
  const remainingMilliseconds =
    departureDate && now > 0 ? departureDate.getTime() - now : null;
  const isDepartureSoon =
    remainingMilliseconds !== null &&
    remainingMilliseconds > 0 &&
    remainingMilliseconds <= 5 * 60 * 1000;

  const totalSeats = Math.max(
    0,
    Math.round(asNumber(tripRow.total_seats, 0)),
  );
  const availableSeats = Math.max(
    0,
    Math.round(asNumber(tripRow.seats_available, 0)),
  );
  const reservedByParticipants = activeParticipants.reduce(
    (sum, participant) => sum + participantSeats(participant),
    0,
  );
  // Round 18: the driver is a participant row too (role 'driver') — the
  // "riders in the lobby" count must not count them as a rider.
  // Round 20: departed riders (status 'cancelled') don't count either.
  const riderCount = activeParticipants.filter(
    (participant) => asText(asRecord(participant).role) !== 'driver',
  ).length;
  const occupiedSeats =
    totalSeats > 0
      ? Math.min(
          totalSeats,
          Math.max(0, totalSeats - Math.min(availableSeats, totalSeats)),
        )
      : reservedByParticipants;
  const seatFillPercent =
    totalSeats > 0 ? Math.round((occupiedSeats / totalSeats) * 100) : 0;
  // Joining from the trip page itself: /home cards link here, and
  // reserve_trip_seat used to be reachable only through /matches — the
  // lobby was a dead end for a verified student who had not joined yet.
  const canJoin =
    !isPreview &&
    currentUserId !== '' &&
    ownActiveParticipant === null &&
    status === 'matching' &&
    availableSeats > 0;

  const pricePerSeat = asNumber(tripRow.price_per_seat_egp, 0);
  const maxWaitMinutes = Math.max(
    0,
    Math.round(asNumber(tripRow.max_wait_minutes, 0)),
  );

  const vehicleName = vehicle
    ? [vehicle.make, vehicle.model].filter(Boolean).join(' ')
    : '';

  return (
    <main dir="rtl" className="min-h-screen bg-[#f6f8f5] text-slate-900">
      <PageHeader />

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {isPreview && <PreviewNotice />}

        {error && (
          <div className="mb-6 flex items-start justify-between gap-4 rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800">
            <span>{error}</span>
            {!isPreview && (
              <button
                type="button"
                onClick={() => void fetchLobby(false)}
                className="shrink-0 font-bold underline underline-offset-4"
              >
                تحديث
              </button>
            )}
          </div>
        )}

        {canJoin ? (
          <section className="mb-6 rounded-3xl border border-teal-200 bg-teal-50 p-5 shadow-sm">
            <h2 className="font-black text-teal-900">
              {isDriverCarpool ? 'الرحلة دي لسه بتقبل ركّاب' : 'مجموعة التقسيم دي لسه بتتجمّع'}
            </h2>
            <p className="mt-1 text-sm leading-6 text-teal-800">
              {isDriverCarpool
                ? 'احجز كرسيك وانضم للمجموعة عشان تتابعوا اللوبي ونقطة التجمّع.'
                : 'انضم للمجموعة عشان تتكلموا في الشات وتختاروا نقطة التجمع اللي تناسبكم.'}
            </p>
            {joinError ? (
              <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
                {joinError}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => void handleJoinTrip()}
              disabled={joining}
              className="tap mt-4 w-full rounded-2xl bg-teal-600 px-5 py-3.5 font-black text-white transition hover:bg-teal-700 disabled:opacity-60"
            >
              {joining ? 'بنضمّك…' : 'انضم للرحلة'}
            </button>
          </section>
        ) : null}

        <section className="mb-6 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="h-1.5 bg-gradient-to-l from-emerald-500 via-teal-500 to-emerald-300" />
          <div className="p-5 sm:p-7">
            <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
              <div>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset ${statusClasses(status)}`}
                  >
                    {statusLabel(status)}
                  </span>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                    {isDriverCarpool
                      ? 'عربية سواق ومشاركة ركاب'
                      : 'راكبين وهنقسم الأجرة'}
                  </span>
                </div>
                <h1 className="text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">
                  رايحين {destination}
                </h1>
                <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
                  التجمع من <span className="font-bold text-slate-800">{meetupName}</span>
                  {' • '}
                  {formatDepartureWindow(
                    departureStart,
                    tripRow.departure_window_end,
                  )}
                </p>
              </div>

              {pricePerSeat > 0 && (
                <div className="shrink-0 rounded-2xl bg-emerald-50 px-5 py-4 text-center ring-1 ring-inset ring-emerald-100">
                  <div className="text-2xl font-black text-emerald-800">
                    {formatNumber(pricePerSeat)} جنيه
                  </div>
                  <div className="mt-1 text-xs font-semibold text-emerald-700">
                    تقريبًا للكرسي
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)]">
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-slate-500">الكراسي</p>
                    <h2 className="mt-1 text-lg font-extrabold">
                      {totalSeats > 0
                        ? `اتحجز ${formatNumber(occupiedSeats)} من ${formatNumber(totalSeats)}`
                        : 'لسه بنراجع الكراسي'}
                    </h2>
                  </div>
                  <span className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700">
                    {availableSeats > 0
                      ? `فاضل ${formatNumber(availableSeats)} كرسي`
                      : 'الرحلة كملت'}
                  </span>
                </div>

                <div
                  className="mt-5 h-3 overflow-hidden rounded-full bg-slate-100"
                  role="progressbar"
                  aria-label="نسبة الكراسي المحجوزة"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={seatFillPercent}
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-emerald-600 to-teal-400 transition-all duration-500"
                    style={{ width: `${seatFillPercent}%` }}
                  />
                </div>
                <p className="mt-3 text-xs leading-5 text-slate-500">
                  {riderCount > 0
                    ? `${formatNumber(riderCount)} من الركاب موجودين في اللوبي`
                    : 'لسه مفيش ركاب ظاهرين في اللوبي'}
                </p>
              </section>

              <section
                className={`rounded-3xl border p-5 shadow-sm ${
                  isDepartureSoon
                    ? 'border-amber-200 bg-amber-50'
                    : 'border-slate-200 bg-white'
                }`}
                aria-live="polite"
              >
                <p className="text-xs font-bold text-slate-500">
                  فاضل على أول ميعاد للتحرك
                </p>
                <div
                  dir="ltr"
                  className={`mt-3 text-right text-2xl font-black tracking-tight sm:text-3xl ${
                    isDepartureSoon ? 'text-amber-800' : 'text-slate-950'
                  }`}
                >
                  {countdownText(departureStart, now)}
                </div>
                <p className="mt-3 text-xs leading-5 text-slate-500">
                  {maxWaitMinutes > 0
                    ? `الاستناد الزيادة لحد ${formatNumber(maxWaitMinutes)} دقيقة، وبعدها صاحب الرحلة يقرر.`
                    : 'جهز نفسك قبل الميعاد بشوية عشان منتوّخرش بعض.'}
                </p>
              </section>
            </div>

            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-emerald-700">تفاصيل المشوار</p>
                  <h2 className="mt-1 text-lg font-extrabold">فين هنتقابل ونركب؟</h2>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-inset ring-slate-100">
                  <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      className="h-5 w-5"
                      aria-hidden="true"
                    >
                      <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" />
                      <circle cx="12" cy="10" r="2.5" />
                    </svg>
                  </div>
                  <h3 className="font-extrabold text-slate-900">{meetupName}</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    {meetupHint ||
                      'صاحب الرحلة لسه مضافش علامة مميزة. اسأل في الشات قبل ما تتحرك.'}
                  </p>
                  {isCreator && !isPreview && (status === 'matching' || status === 'locked') ? (
                    <div className="mt-3">
                      {meetupPickerOpen ? (
                        <div className="space-y-2">
                          {meetupOptions.map((point) => (
                            <button
                              key={point.id}
                              type="button"
                              disabled={meetupSaving}
                              onClick={() => void saveMeetupPoint(point.id)}
                              className="tap block w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-right text-sm font-bold text-slate-800 transition hover:border-emerald-400 disabled:opacity-60"
                            >
                              {point.name}
                              {point.landmark_hint ? (
                                <span className="block text-xs font-semibold text-slate-500">
                                  {point.landmark_hint}
                                </span>
                              ) : null}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setMeetupPickerOpen(false)}
                            className="text-xs font-bold text-slate-500 underline underline-offset-4"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openMeetupPicker()}
                          className="tap rounded-xl bg-emerald-600 px-4 py-2 text-sm font-extrabold text-white transition hover:bg-emerald-700"
                        >
                          غيّر نقطة التجمع
                        </button>
                      )}
                      {meetupMsg ? (
                        <p className="mt-2 text-xs font-semibold text-emerald-700">{meetupMsg}</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-inset ring-slate-100">
                  <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl bg-blue-100 text-blue-700">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      className="h-5 w-5"
                      aria-hidden="true"
                    >
                      <path d="m5 17-1 2M19 17l1 2M3 12l2-6h14l2 6M3 12h18v6H3z" />
                      <path d="M6 15h.01M18 15h.01" />
                    </svg>
                  </div>

                  {isDriverCarpool ? (
                    vehicle && vehicleName ? (
                      <>
                        <h3 className="font-extrabold text-slate-900">
                          {vehicleName}
                        </h3>
                        <p className="mt-2 text-sm text-slate-600">
                          اللون: {vehicle.color || 'مش مضاف'}
                        </p>
                        <div className="mt-3 inline-flex rounded-lg border-2 border-slate-700 bg-white px-3 py-1.5 font-mono text-sm font-bold tracking-wide text-slate-900">
                          {vehicle.plate_number || 'الرقم لسه مش مضاف'}
                        </div>
                      </>
                    ) : (
                      <>
                        <h3 className="font-extrabold text-slate-900">عربية السواق</h3>
                        <p className="mt-2 text-sm leading-6 text-slate-600">
                          بيانات العربية ولونها ورقمها هتظهر هنا أول ما السواق يضيفها.
                        </p>
                      </>
                    )
                  ) : (
                    <>
                      <h3 className="font-extrabold text-slate-900">مجموعة تقاسم</h3>
                      <p className="mt-2 text-sm leading-6 text-slate-600">
                        اتكلموا في الشات، اختاروا نقطة التجمع، واتفقوا مع بعض على هتتحركوا إزاي.
                      </p>
                    </>
                  )}
                </div>
              </div>
            </section>

            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-emerald-700">الناس اللي معاك</p>
                  <h2 className="mt-1 text-lg font-extrabold">ركاب الرحلة</h2>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">
                  {formatNumber(activeParticipants.length)} موجودين
                </span>
              </div>

              {creatorId !== '' &&
                creatorId !== currentUserId &&
                currentUserId !== '' && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 px-4 py-3 ring-1 ring-inset ring-slate-100">
                    <p className="text-sm font-bold text-slate-700">
                      صاحب الرحلة (السواق)
                    </p>
                    <button
                      type="button"
                      disabled={blockPendingId === creatorId}
                      onClick={() => void toggleBlock(creatorId)}
                      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition disabled:opacity-60 ${
                        blockedIds.has(creatorId)
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-red-200 hover:text-red-700'
                      }`}
                    >
                      {blockPendingId === creatorId
                        ? 'لحظة…'
                        : blockedIds.has(creatorId)
                          ? 'إلغاء حظر صاحب الرحلة'
                          : 'حظر صاحب الرحلة'}
                    </button>
                  </div>
                )}

              {blockError && (
                <p
                  role="alert"
                  className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
                >
                  {blockError}
                </p>
              )}

              {blockedIds.size > 0 && (
                <p className="mb-4 text-xs leading-5 text-slate-500">
                  المحظور مش هيظهر لك في المطابقات الجاية، وتقدر تلغي الحظر من
                  صفحة حسابك.
                </p>
              )}

              {activeParticipants.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500">
                  لسه مفيش ركاب ظاهرين. أول ما حد يحجز كرسي هتلاقيه هنا.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {activeParticipants.map((participant, index) => {
                    const row = asRecord(participant);
                    const profile = participantProfile(participant);
                    const name =
                      asText(profile.full_name) || 'راكب مع FareShare';
                    const faculty = asText(profile.faculty);
                    const rating = asNumber(profile.rating_avg, Number.NaN);
                    const userId = asText(row.user_id);
                    const isHost = userId !== '' && userId === creatorId;
                    const seats = participantSeats(participant);
                    const participantId =
                      asText(row.id) || userId || `participant-${index}`;

                    return (
                      <li
                        key={participantId}
                        className="flex items-center gap-3 py-4 first:pt-1 last:pb-0"
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-100 to-teal-50 text-base font-black text-emerald-800 ring-1 ring-inset ring-emerald-200">
                          {name.trim().charAt(0) || '؟'}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate font-bold text-slate-900">{name}</p>
                            {isHost && (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                                صاحب الرحلة
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            {faculty || 'الكلية مش مضافة'}
                            {Number.isFinite(rating) && (
                              <>
                                <span className="mx-2 text-slate-300">•</span>
                                <span className="text-amber-500">★</span>{' '}
                                {formatNumber(rating)}
                              </>
                            )}
                          </p>
                        </div>

                        {seats > 1 && (
                          <span className="shrink-0 text-xs font-semibold text-slate-500">
                            {formatNumber(seats)} كراسي
                          </span>
                        )}

                        {!isHost &&
                          userId !== '' &&
                          userId !== currentUserId &&
                          currentUserId !== '' && (
                            <button
                              type="button"
                              disabled={blockPendingId === userId}
                              onClick={() => void toggleBlock(userId)}
                              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition disabled:opacity-60 ${
                                blockedIds.has(userId)
                                  ? 'border-red-200 bg-red-50 text-red-700'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-red-200 hover:text-red-700'
                              }`}
                            >
                              {blockPendingId === userId
                                ? 'لحظة…'
                                : blockedIds.has(userId)
                                  ? 'إلغاء الحظر'
                                  : 'حظر'}
                            </button>
                          )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {isCreator && (
            <section className="rounded-3xl border border-slate-200 bg-slate-950 p-5 text-white shadow-sm sm:p-6">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <p className="text-xs font-bold text-emerald-300">كنترول صاحب الرحلة</p>
                  <h2 className="mt-1 text-lg font-extrabold">الخطوة الجاية</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-300">
                    {status === 'matching'
                      ? 'لما الركاب يكملوا، اقفل الحجز عشان مفيش حد جديد يدخل.'
                      : status === 'locked'
                        ? 'لما توصل لنقطة التجمع، ابدأ التجمع وخلي الكل يبعت مكانه.'
                        : status === 'boarding'
                          ? 'لما الكل يركب، ابدأ الرحلة من هنا.'
                          : status === 'in_progress'
                            ? 'لما توصلوا بالسلامة، أنهِ الرحلة عشان تتسجل في سجل الرحلات.'
                            : `الرحلة دلوقتي في حالة «${statusLabel(status)}».`}
                  </p>
                </div>

                {status === 'matching' && (
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => void advanceTripStatus('locked')}
                    className="shrink-0 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-slate-950 transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {actionPending ? 'بنحفظ…' : 'قفل الحجز'}
                  </button>
                )}

                {status === 'locked' && (
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => void advanceTripStatus('boarding')}
                    className="shrink-0 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {actionPending ? 'بنحفظ…' : 'ابدأ التجمع'}
                  </button>
                )}

                {status === 'boarding' && (
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => void advanceTripStatus('in_progress')}
                    className="shrink-0 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {actionPending ? 'بنحفظ…' : 'ابدأ الرحلة'}
                  </button>
                )}

                {status === 'in_progress' && (
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => void advanceTripStatus('completed')}
                    className="shrink-0 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-slate-950 transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {actionPending ? 'بنحفظ…' : 'إنهاء الرحلة'}
                  </button>
                )}
              </div>

              {/* Round 20: the boarding PIN was generated at creation and
                  never shown anywhere — not even to the creator — so riders
                  could never board (the meetup page asks for a PIN nobody
                  can read). Show it to the creator only; riders get it
                  verbally from the captain at the car. */}
              {boardingPin !== '' &&
                status !== 'completed' &&
                status !== 'cancelled' && (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/10 px-4 py-3 ring-1 ring-inset ring-white/15">
                    <div>
                      <p className="text-xs font-bold text-emerald-300">
                        رقم الركوب السري
                      </p>
                      <p className="mt-1 text-xs leading-5 text-slate-300">
                        قوله للركاب لما يركبوا — هما هيأكدوا بيه ركوبهم من صفحة
                        التجمع.
                      </p>
                    </div>
                    <span
                      dir="ltr"
                      className="rounded-xl bg-white px-4 py-2 text-center font-mono text-2xl font-black tracking-[0.3em] text-slate-950"
                    >
                      {boardingPin}
                    </span>
                  </div>
                )}

              {(status === 'matching' || status === 'locked') && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                  <p className="text-xs leading-5 text-slate-400">
                    لو الخطة اتغيرت، إلغاء الرحلة بيخفيها من القوايم وبيبعت
                    تنبيه في الشات.
                  </p>
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => {
                      if (cancelArmed) {
                        void cancelTrip();
                      } else {
                        setCancelArmed(true);
                      }
                    }}
                    className="shrink-0 rounded-xl border border-red-400/60 bg-transparent px-4 py-2.5 text-sm font-extrabold text-red-300 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {cancelArmed ? 'متأكد؟ دوس تاني للإلغاء' : 'إلغاء الرحلة'}
                  </button>
                </div>
              )}

              {actionError && (
                <p role="alert" className="mt-4 rounded-xl bg-red-950/60 px-3 py-2 text-sm text-red-200">
                  {actionError}
                </p>
              )}
            </section>
            )}

            {/* Round 20: a rider who changes plans can leave while the trip
                can still change (matching/locked) — the seat goes back to
                the pool via the RPC. The creator cancels instead. */}
            {canLeave && (
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold">مش هتقدر تيجي؟</h2>
                    <p className="mt-1 text-sm leading-6 text-slate-600">
                      مغادرتك بترجّع الكرسي لغيرك وبتفتح طلبك للمطابقة تاني.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={leavePending}
                    onClick={() => {
                      if (leaveArmed) {
                        void leaveTrip();
                      } else {
                        setLeaveArmed(true);
                      }
                    }}
                    className="shrink-0 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-extrabold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {leavePending
                      ? 'بنلغي حجزك…'
                      : leaveArmed
                        ? 'متأكد؟ دوس تاني للمغادرة'
                        : 'مغادرة الرحلة'}
                  </button>
                </div>
                {leaveError && (
                  <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                    {leaveError}
                  </p>
                )}
              </section>
            )}
          </div>

          <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-6">
            <div className="border-b border-slate-100 px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-extrabold">شات الرحلة</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    اتفقوا على المكان من غير ما تضيعوا في الرسايل
                  </p>
                </div>
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  بيتحدث لوحده
                </span>
              </div>
            </div>

            <div
              ref={chatScrollRef}
              className="h-[25rem] space-y-4 overflow-y-auto bg-slate-50/70 px-4 py-5 sm:h-[28rem]"
              aria-live="polite"
              aria-label="رسايل الرحلة"
            >
              {visibleMessages.length === 0 ? (
                <div className="flex h-full items-center justify-center px-6 text-center">
                  <div>
                    <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-emerald-600 shadow-sm">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        className="h-6 w-6"
                        aria-hidden="true"
                      >
                        <path d="M21 12a8 8 0 0 1-8 8H5l-3 2 1-5a9 9 0 1 1 18-5Z" />
                      </svg>
                    </div>
                    <p className="font-bold text-slate-700">الشات لسه هادي</p>
                    <p className="mt-2 text-sm leading-6 text-slate-500">
                      ابعت سلام أو قول لهم إنت فين عشان التجمع يبقى أسهل.
                    </p>
                  </div>
                </div>
              ) : (
                visibleMessages.map((message, index) => {
                  const row = asRecord(message);
                  const messageType = asText(row.message_type) || 'text';
                  const body = asText(row.body);
                  const messageId =
                    asText(row.id) ||
                    `${asText(row.created_at)}-${index.toString()}`;

                  if (messageType === 'system') {
                    return (
                      <div key={messageId} className="flex justify-center">
                        <p className="max-w-[90%] rounded-full bg-slate-200/70 px-3 py-1.5 text-center text-[11px] leading-5 text-slate-600">
                          {body}
                        </p>
                      </div>
                    );
                  }

                  const senderId = asText(row.sender_id);
                  const senderParticipant = participants.find(
                    (participant) =>
                      asText(asRecord(participant).user_id) === senderId,
                  );
                  const senderProfile = participantProfile(senderParticipant);
                  const senderName =
                    asText(senderProfile.full_name) ||
                    (senderId === creatorId ? 'صاحب الرحلة' : 'عضو في الرحلة');
                  const isHostMessage =
                    senderId !== '' && senderId === creatorId;
                  const isQuickStatus = messageType === 'quick_status';

                  return (
                    <div key={messageId} className="flex items-start gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white text-xs font-black text-emerald-700 shadow-sm ring-1 ring-slate-200">
                        {senderName.trim().charAt(0) || '؟'}
                      </div>

                      <div className="min-w-0 max-w-[85%]">
                        <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                          <span className="text-xs font-bold text-slate-700">
                            {senderName}
                          </span>
                          {isHostMessage && (
                            <span className="text-[10px] font-semibold text-emerald-600">
                              صاحب الرحلة
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400">
                            {formatTime(row.created_at)}
                          </span>
                        </div>

                        <div
                          className={`rounded-2xl rounded-tr-md px-3.5 py-2.5 text-sm leading-6 shadow-sm ${
                            isQuickStatus
                              ? 'border border-emerald-100 bg-emerald-50 font-semibold text-emerald-900'
                              : 'border border-slate-100 bg-white text-slate-800'
                          }`}
                        >
                          {isQuickStatus && (
                            <span className="mb-1 block text-[10px] font-bold text-emerald-600">
                              تحديث سريع
                            </span>
                          )}
                          {body}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-slate-100 bg-white p-4">
              {!canChat && !loading && (
                <p className="mb-3 rounded-xl bg-slate-100 px-3 py-2 text-xs leading-5 text-slate-600">
                  {currentUserId === ''
                    ? 'سجّل دخول واشترك في الرحلة عشان تقدر تبعت في الشات.'
                    : 'الشات للمشاركين المؤكدين في الرحلة بس.'}
                </p>
              )}
              <div className="mb-3 flex flex-wrap gap-2">
                {QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={sending || !canChat}
                    onClick={() => void sendMessage(chip, 'quick_status')}
                    className="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 transition hover:border-emerald-200 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              {chatError && (
                <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-xs leading-5 text-red-700">
                  {chatError}
                </p>
              )}

              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendMessage(draft, 'text');
                }}
              >
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  maxLength={500}
                  disabled={sending || !canChat}
                  placeholder="اكتب رسالة للي في الرحلة…"
                  aria-label="رسالتك لركاب الرحلة"
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-400 focus:bg-white focus:ring-4 focus:ring-emerald-100 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={sending || draft.trim() === '' || !canChat}
                  className="shrink-0 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
                >
                  {sending ? '…' : 'ابعت'}
                </button>
              </form>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

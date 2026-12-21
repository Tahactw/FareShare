'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useDialogA11y } from '@/lib/useDialogA11y';
import {
  getDb,
  getSessionUser,
  isBackendConfigured,
  TRIP_PUBLIC_COLUMNS,
} from '@/lib/backend';
import { AVATAR_URL_REFRESH_MS, getAvatarUrl } from '@/lib/upload';
import { resolveTripId } from '@/lib/trip-id';
import {
  meetupCoordinatesForName,
} from '@/lib/meetup-points';
import {
  canChangeMeetupPoint,
  canLeaveTrip,
  tripLifecycleStep,
} from '@/lib/trip-lifecycle';
import { parseAlreadyActiveTripId } from '@/lib/one-active-trip';
import { offerSecondsLeft, waitlistStateLabel } from '@/lib/waitlist';
import { formatVehicleHeader, type VehicleHeader } from '@/lib/vehicle-header';
import { haptic } from '@/lib/haptics';
import { nameInitial } from '@/lib/display-name';
import {
  capCodePoints,
  stripInvisibleControls,
} from '@/lib/invisible-controls';
import {
  confirmMessage,
  markOptimistic,
  mergeOptimisticMessages,
  pruneConfirmedOptimistic,
  removeOptimistic,
  type OptimisticMessage,
} from '@/lib/optimistic-messages';
import { isOffline, offlineActionMessage } from '@/lib/offline';
import { useAuthIdentityInvalidation } from '@/lib/useAuthIdentityInvalidation';
import { usePolling } from '@/lib/usePolling';
import TripLiveTracking from '@/components/TripLiveTracking';
import ShareTripButton from '@/components/ShareTripButton';
import DriverTrustCard from '@/components/DriverTrustCard';
import TripSafetyActions from '@/components/TripSafetyActions';
import {
  ArrowRight,
  BadgeCheck,
  Car,
  Lock,
  LogOut,
  MapPin,
  MoreVertical,
  Plus,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import type {
  MeetupPoint,
  Trip,
  TripMessage,
  TripParticipant,
  UserProfile,
} from '@/lib/backend';


type ProfileRow = Pick<UserProfile, 'full_name' | 'faculty' | 'rating_avg'> & {
  avatar_key?: string | null;
  // Driver trust card (#952), merged from get_trip_members below.
  rating_count?: number | null;
  completed_driver_trips?: number | null;
  student_verified?: boolean | null;
  driver_verified?: boolean | null;
  vehicle_verified?: boolean | null;
};

type ParticipantRow = TripParticipant & {
  user_profiles?: ProfileRow | ProfileRow[] | null;
};

type MessageRow = TripMessage;

type MockLobby = {
  trip: Trip;
  participants: ParticipantRow[];
  messages: MessageRow[];
  meetup: MeetupPoint;
};

const numberFormatter = new Intl.NumberFormat('ar-EG', {
  maximumFractionDigits: 1,
});

// Chat timestamps are Cairo campus times (same pin as the departure
// header below); a device in another timezone must not shift them.
const timeFormatter = new Intl.DateTimeFormat('ar-EG', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Africa/Cairo',
});

const cairoDayFormatter = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Africa/Cairo',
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

// Gemini driver batch: meetup names come from the DB with Latin digits
// («بوابة 3») — display them Arabic-Indic («بوابة ٣») like the rest.
function arabicDigits(text: string): string {
  return text.replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
}

function formatTime(value: unknown): string {
  const date = validDate(value);
  if (!date) return '—';
  // Time alone reads as today; chat history from an earlier day must
  // name its date or an old message looks like it just arrived.
  // Same-day is a Cairo-day question, matching the pinned formatter:
  // device-local getters would call a message "today" on the wrong day
  // for anyone whose phone timezone is not Cairo.
  const sameDay =
    cairoDayFormatter.format(date) === cairoDayFormatter.format(new Date());
  if (sameDay) return timeFormatter.format(date);
  const day = new Intl.DateTimeFormat('ar-EG', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Cairo',
  }).format(date);
  return `${day}، ${timeFormatter.format(date)}`;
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
          rating_count: 37,
          completed_driver_trips: 52,
          student_verified: true,
          driver_verified: true,
          vehicle_verified: true,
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
          rating_count: 12,
          completed_driver_trips: 0,
          student_verified: true,
          driver_verified: false,
          vehicle_verified: false,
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
        body: 'في الطريق',
        created_at: new Date(now - 2 * 60 * 1000).toISOString(),
      },
    ] as unknown as MessageRow[],
    meetup: {
      id: 'preview-meetup',
      campus_id: 'preview-campus',
      name: 'بوابة 1',
      landmark_hint: 'جنب كشك الأمن، ناحية موقف الميكروباص',
    } as unknown as MeetupPoint,
  };
}

// Keyed by trip id: client-side navigation from trip A's lobby to
// trip B's (notification click, back/forward) reuses this component
// instance, so without the key every useState below carries over —
// chat draft, optimistic messages, leave/lifecycle two-tap armed
// state — and A's trip/participants/messages render under B's URL
// until B loads (forever if B's load fails) while the handlers
// already target B. An in-flight A fetch could also commit after
// the navigation. The key forces a full remount per trip.
export default function TripLobbyPage() {
  const params = useParams<{ id?: string | string[] }>();
  const tripId = resolveTripId(params.id);
  return <TripLobbyPageInner key={tripId} />;
}

function TripLobbyPageInner() {
  const params = useParams<{ id?: string | string[] }>();
  const router = useRouter();
  const routeId = resolveTripId(params.id);

  const [db] = useState(() => getDb());
  // getDb() is also null when a configured backend failed to
  // initialize; only an unconfigured backend is true preview, so a
  // configured-but-failed backend must not seed the mock lobby.
  const isPreview = db === null && !isBackendConfigured();
  const backendUnavailable = db === null && isBackendConfigured();

  const [trip, setTrip] = useState<Trip | null>(null);
  const [participants, setParticipants] = useState<ParticipantRow[]>([]);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [meetup, setMeetup] = useState<MeetupPoint | null>(null);

  const [loading, setLoading] = useState(!isPreview && !backendUnavailable);
  const [error, setError] = useState<string | null>(
    backendUnavailable
      ? 'مش قادرين نحمّل بيانات الرحلة دلوقتي. جرّب تاني بعد شوية.'
      : null,
  );

  const [draft, setDraft] = useState('');
  // Lobby redesign (#1537): overflow menu (lock booking / leave) and
  // the full-height chat scroller that pins to the newest message.
  const [menuOpen, setMenuOpen] = useState(false);
  // Member actions sheet (#1552, Taha 2026-12-21 «هلي دول يظهروا لما
  // واحد يدوس على الصورة او الاسم بشكل حلو»): block/remove live in a
  // bottom sheet opened from the member's avatar/name in the seats
  // strip, not as an ugly text row under the seats.
  const [memberSheetId, setMemberSheetId] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const memberSheetRef = useDialogA11y<HTMLDivElement>(
    memberSheetId !== null,
    () => setMemberSheetId(null),
  );
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  // #1570 (Taha 2026-12-21 «انا عايز التطبيق ثابت الكمبوزر وكل
  // حاجة المفروض تكون ثابته تكون ثابته»): lock the shell scroller
  // while the lobby is mounted. The lobby column is exactly the
  // scrollport height, but on a real phone the shell scroller
  // (#app-scroll, pb-28) plus browser-chrome/safe-area rounding
  // still left it a few scrollable pixels, so any drag outside
  // the messages moved the whole lobby — header, seats and
  // composer included. Inline styles on the scroller itself are
  // deploy-proof (a page left open across deploys keeps old CSS).
  // Only #lobby-chat-messages scrolls; everything else is fixed.
  // Restored on unmount so other pages keep their scroll.
  useEffect(() => {
    const scroller = document.getElementById('app-scroll');
    if (!scroller) return;
    const prev = {
      overflowY: scroller.style.overflowY,
      overscrollBehavior: scroller.style.overscrollBehavior,
      scrollTop: scroller.scrollTop,
      htmlOverscroll: document.documentElement.style.overscrollBehavior,
      bodyOverscroll: document.body.style.overscrollBehavior,
    };
    scroller.scrollTop = 0;
    scroller.style.overflowY = 'hidden';
    scroller.style.overscrollBehavior = 'none';
    document.documentElement.style.overscrollBehavior = 'none';
    document.body.style.overscrollBehavior = 'none';
    return () => {
      scroller.style.overflowY = prev.overflowY;
      scroller.style.overscrollBehavior = prev.overscrollBehavior;
      document.documentElement.style.overscrollBehavior = prev.htmlOverscroll;
      document.body.style.overscrollBehavior = prev.bodyOverscroll;
    };
  }, []);
  // Issue #938: optimistic bubbles live apart from server messages
  // until the insert confirms; the client-generated row id is the
  // shared identity, so the 2s poll can never duplicate them.
  const [optimisticMessages, setOptimisticMessages] = useState<
    OptimisticMessage[]
  >([]);
  const optimisticSeqRef = useRef(0);
  const optimisticInFlightRef = useRef<Set<string>>(new Set());
  const [chatError, setChatError] = useState<string | null>(null);

  // Rider leave (two-tap confirm; leave goes through the
  // leave_trip RPC, which restores seats and offers the waitlist).
  const [leaveArmed, setLeaveArmed] = useState(false);
  const [leavePending, setLeavePending] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  // Creator lifecycle step (lock -> boarding -> start -> finish): the DB
  // trigger only allows that forward chain and RLS only the creator, but
  // no UI ever advanced it — trips stayed 'matching' forever, the meetup
  // auto-start (boarding -> in_progress) was unreachable, and a trip that
  // somehow reached boarding/in_progress bricked the creator (publishing
  // blocked regardless of window, leave closed). Two-tap arm per status,
  // auto-disarming, like leave.
  const [lifecycleArmedFor, setLifecycleArmedFor] = useState<string | null>(
    null,
  );
  const [lifecyclePending, setLifecyclePending] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const lifecycleArmTimerRef = useRef<number | null>(null);

  const [currentUserId, setCurrentUserId] = useState('');
  // Issue #988: vehicle header from the members-gated RPC only. The
  // fetched header is keyed by trip+user+vehicle and only rendered
  // while the key still matches, so a plate from a previous account
  // or trip can never linger across identity/trip changes — without
  // a synchronous setState clear inside the effect. This hook block
  // must stay above the `if (!trip)` early return below: the first
  // version sat after it, so hook order changed when the trip loaded
  // (rules-of-hooks error on main).
  const [vehicleHeaderState, setVehicleHeaderState] = useState<{
    key: string;
    header: VehicleHeader | null;
  } | null>(null);
  const headerTripRow = asRecord(trip);
  const vehicleIdForHeader = asText(headerTripRow.vehicle_id);
  const isDriverTripForHeader =
    asText(headerTripRow.trip_mode) === 'driver_carpool';
  const vehicleHeaderKey = `${routeId}|${currentUserId}|${vehicleIdForHeader}`;
  const vehicleHeader = isPreview
    ? isDriverTripForHeader
      ? { label: 'فضي هيونداي إلنترا', plate: 'أ ب ج ١٣٢' }
      : null
    : vehicleHeaderState?.key === vehicleHeaderKey
      ? vehicleHeaderState.header
      : null;
  useEffect(() => {
    if (isPreview || !db || !isDriverTripForHeader || !vehicleIdForHeader || !currentUserId) return;
    let cancelled = false;
    void db
      .rpc('get_trip_vehicle', { p_trip_id: routeId })
      .then(({ data }) => {
        if (cancelled || !Array.isArray(data)) return;
        setVehicleHeaderState({
          key: vehicleHeaderKey,
          header: formatVehicleHeader(data[0] as never),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [db, isPreview, isDriverTripForHeader, vehicleIdForHeader, currentUserId, routeId, vehicleHeaderKey]);
  const [identityResolved, setIdentityResolved] = useState(false);
  const [joining, setJoining] = useState(false);
  const [switchFromTripId, setSwitchFromTripId] = useState<string | null>(null);
  // Issue #957: own waitlist row for this trip (waiting/offered).
  const [waitlistRow, setWaitlistRow] = useState<{
    status: string;
    offer_expires_at: string | null;
  } | null>(null);
  const [waitlistPending, setWaitlistPending] = useState(false);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [joinError, setJoinError] = useState<string | null>(null);
  const [meetupPickerOpen, setMeetupPickerOpen] = useState(false);
  const [meetupOptions, setMeetupOptions] = useState<
    Array<{ id: string; name: string; landmark_hint: string }>
  >([]);
  const [meetupSaving, setMeetupSaving] = useState(false);
  const [meetupMsg, setMeetupMsg] = useState<string | null>(null);
  // Meetup coordinates (#822) come from src/lib/meetup-points.ts keyed
  // by point name — NOT the DB `location` column, whose seeded value
  // is a placeholder ~10 km from the real campus. Unknown/legacy
  // points get null: name-only header, and the
  // driver tracking card falls back to the destination target.
  const meetupCoordinates = meetupCoordinatesForName(meetup?.name);
  const [blockedIds, setBlockedIds] = useState<ReadonlySet<string>>(new Set());
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({});
  // Avatar signed URLs expire after 300s (upload.ts) and the lobby is
  // long-lived (waiting/tracking, 2s poll): caching the first URL per
  // user forever left member avatars broken from minute five until a
  // manual reload, and a member changing their photo kept the stale
  // (then expired) URL. Track key + fetch time per user and re-sign
  // on key change or before expiry; the poll re-runs this effect, so
  // the age check is the timer. Failures back off 30s instead of
  // hammering storage every poll, and keep the current URL meanwhile.
  const avatarFetchRef = useRef<
    Record<
      string,
      { key: string; fetchedAt: number; lastAttemptAt: number; inFlight: boolean }
    >
  >({});
  useEffect(() => {
    const now = Date.now();
    for (const participant of participants.filter(
        (row) => !['cancelled', 'canceled', 'declined', 'left'].includes(asText(asRecord(row).status)),
      )) {
      const row = asRecord(participant);
      const userId = asText(row.user_id);
      const key = asText(participantProfile(participant).avatar_key);
      if (!userId || !key) continue;
      const entry = avatarFetchRef.current[userId];
      const fresh =
        entry &&
        entry.key === key &&
        now - entry.fetchedAt < AVATAR_URL_REFRESH_MS;
      if (fresh || entry?.inFlight) continue;
      if (entry && entry.key === key && now - entry.lastAttemptAt < 30_000) {
        continue;
      }
      const attempt = {
        key,
        fetchedAt: entry?.key === key ? entry.fetchedAt : 0,
        lastAttemptAt: now,
        inFlight: true,
      };
      avatarFetchRef.current[userId] = attempt;
      void getAvatarUrl(key)
        .then((url) => {
          // A newer attempt (key change / identity reset) superseded
          // this one: never let its result overwrite the cache.
          if (avatarFetchRef.current[userId] !== attempt) return;
          attempt.inFlight = false;
          if (url) {
            attempt.fetchedAt = Date.now();
            // No effect-cleanup gate here: the 2s poll re-runs this
            // effect, so a cleanup flag would drop any fetch slower
            // than one poll while fetchedAt above marked it fresh.
            // The attempt-identity check is the stale guard.
            setAvatarUrls((prev) => ({ ...prev, [userId]: url }));
          }
        })
        .catch(() => {
          if (avatarFetchRef.current[userId] === attempt) {
            attempt.inFlight = false;
          }
        });
    }
  }, [participants]);

  const [blockPendingId, setBlockPendingId] = useState<string | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  // Issue #956: creator participant removal, two-tap armed per person.
  const [removeArmedId, setRemoveArmedId] = useState<string | null>(null);
  const [removePendingId, setRemovePendingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const fetchingRef = useRef(false);
  // Bumped on cross-tab identity change: an in-flight poll/identity
  // load started for the previous account must not repopulate the
  // cleared lobby when it resolves.
  const identityEpochRef = useRef(0);
  // Cross-action locks (Gemini-scoped): join/leave/save-meetup/send
  // each disabled only themselves with state busy flags (stale within
  // the same tick), so double-tap duplicated messages/RPCs and a
  // creator's meetup save could land after his leave/admin transfer
  // (RLS checks creator_id, unchanged by leaving), while a rider's
  // send raced his leave. One synchronous owner-token lock serializes
  // those four; block toggle gets its own lock (independent of chat),
  // and the meetup picker load gets a loading ref + generation guard
  // so a load resolving after save-close/leave cannot reopen it.
  // Invalidation drops all three.
  const actionLockRef = useRef<symbol | null>(null);
  const blockLockRef = useRef<symbol | null>(null);
  const pickerLoadRef = useRef<symbol | null>(null);
  const pickerGenRef = useRef(0);
  const refetchAfterInFlightRef = useRef(false);
  // Mode of the queued refetch: a queued foreground load keeps its
  // loading state, a queued visibility-return refresh stays silent.
  const refetchShowLoadingRef = useRef(false);
  const [identityReloadKey, setIdentityReloadKey] = useState(0);
  const mountedRef = useRef(true);
  // Tracks whether a trip ever loaded successfully; fetchLobby's catch cannot read trip state without a stale closure.
  const tripLoadedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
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
        setIdentityResolved(true);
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
        // Identity is still resolved (as a guest) so the invite
        // sign-in CTA is not stuck hidden on a session-read hiccup.
        if (active) setIdentityResolved(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [db, identityReloadKey]);

  async function removeParticipant(targetUserId: string) {
    if (!db || !routeId || removePendingId) return;
    if (removeArmedId !== targetUserId) {
      setRemoveArmedId(targetUserId);
      setRemoveError(null);
      return;
    }
    const epoch = identityEpochRef.current;
    setRemovePendingId(targetUserId);
    setRemoveError(null);
    try {
      const { error } = await db.rpc('remove_trip_participant', {
        p_trip_id: routeId,
        p_user_id: targetUserId,
      });
      if (error) throw error;
      if (epoch === identityEpochRef.current) {
        setRemoveArmedId(null);
        await fetchLobby(false);
      }
    } catch (e) {
      if (epoch !== identityEpochRef.current) return;
      const message =
        e instanceof Error
          ? e.message
          : typeof e === 'object' && e !== null && 'message' in e
            ? String((e as { message?: unknown }).message ?? '')
            : String(e ?? '');
      setRemoveError(
        /participant_not_removable/i.test(message)
          ? 'المشارك ده ركب فعلًا أو حالته اتقفلت، فمينفعش يتشال دلوقتي.'
          : /trip_not_open/i.test(message)
            ? 'المشوار بدأ خلاص، فمينفعش تشيل مشاركين دلوقتي.'
            : 'معرفناش نشيل المشارك دلوقتي. جرّب تاني.',
      );
      setRemoveArmedId(null);
    } finally {
      if (epoch === identityEpochRef.current) setRemovePendingId(null);
    }
  }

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

    if (blockLockRef.current) return;
    const token = Symbol();
    blockLockRef.current = token;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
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
        if (!stale()) {
          setBlockedIds((current) => {
            const next = new Set(current);
            next.delete(targetUserId);
            return next;
          });
        }
      } else {
        const { error } = await db.from('user_blocks').insert({
          blocker_id: currentUserId,
          blocked_id: targetUserId,
        });
        if (error) throw error;
        if (!stale()) {
          setBlockedIds((current) => new Set(current).add(targetUserId));
        }
      }
    } catch (caughtError) {
      if (stale()) return;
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
      // بس نفس الـ WRITE_CONFLICT بيطوي كمان رفض RLS: جلسة منتهية بعد الـmount
      // بتفشّل user_blocks_insert_own WITH CHECK، فاعتبار أي تعارض «محظور
      // بالفعل» كان هيعلّم الهدف محظور محليًا مع إن مفيش صف على السيرفر.
      // ونفس الانتهاء في اتجاه إلغاء الحظر بيخلي الـdelete يرجع 0 صف
      // ('unblock matched 0 rows') مع إن الحظر لسه شغال. فصلهم بـ oracle
      // re-read + live-session split (نمط PR #56): الـ round-trip بتاع الـoracle
      // بيثبت إن الشبكة شغالة، فقراءة الجلسة الحية هنا ليها معنى (قاعدة PR #52).
      if (
        errorMessage.includes('block_limit_reached') ||
        errorMessage.includes('block_rate_limited')
      ) {
        setBlockError(
          errorMessage.includes('block_limit_reached')
            ? 'وصلت لأقصى عدد حظر مسموح. شيل حظر حد الأول وبعدين جرّب تاني.'
            : 'حظرت ناس كتير في وقت قصير — استنى شوية وبعدين جرّب تاني.',
        );
        return;
      }
      const isDuplicate =
        errorCode === '23505' ||
        errorCode === 'WRITE_CONFLICT' ||
        /duplicate|unique|conflict/i.test(errorMessage);
      const isUnblockZeroRows = errorMessage === 'unblock matched 0 rows';
      if (!isDuplicate && !isUnblockZeroRows) {
        setBlockError('معرفناش نحدّث الحظر دلوقتي. جرّب تاني.');
      } else {
        const oracle = await db
          .from('user_blocks')
          .select('blocker_id')
          .eq('blocker_id', currentUserId)
          .eq('blocked_id', targetUserId)
          .maybeSingle();
        const liveUser = await getSessionUser();
        const outcome = classifyBlockToggleError({
          isDuplicate,
          isUnblockZeroRows,
          oracleReadFailed: !!oracle.error,
          oracleRowExists: !oracle.error && !!oracle.data,
          liveSessionUserId: liveUser?.id ?? null,
          mountUserId: currentUserId,
        });
        if (stale()) return;
        if (outcome === 'markBlocked') {
          setBlockedIds((current) => new Set(current).add(targetUserId));
        } else if (outcome === 'session') {
          setBlockError(
            'انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.',
          );
        } else {
          setBlockError('معرفناش نحدّث الحظر دلوقتي. جرّب تاني.');
        }
      }
    } finally {
      if (blockLockRef.current === token) blockLockRef.current = null;
      if (!stale()) setBlockPendingId(null);
    }
  }

  const fetchLobby = useCallback(
    async (showLoading = false, queueIfBusy = false): Promise<boolean> => {
      if (!db || !routeId) return true;
      if (fetchingRef.current) {
        // A foreground (identity-change) fetch blocked by an
        // in-flight poll must not be dropped: the poll's finally
        // re-runs it under the new epoch. A visibility-return
        // refresh queues the same way (silently): the in-flight
        // fetch may have started before the tab hid, so dropping
        // the return refresh would leave stale chat on screen.
        if (showLoading || queueIfBusy) {
          refetchAfterInFlightRef.current = true;
          if (showLoading) refetchShowLoadingRef.current = true;
        }
        // Busy is not a failure: the in-flight fetch (plus any queued
        // refetch) covers this tick, so the poller must not back off.
        return true;
      }
      const epoch = identityEpochRef.current;

      fetchingRef.current = true;
      if (showLoading) setLoading(true);

      try {
        const [tripResponse, participantsResponse, messagesResponse] =
          await Promise.all([
            db.from('trips').select(TRIP_PUBLIC_COLUMNS).eq('id', routeId).single(),
            // No user_profiles embed: profile RLS is own-or-admin, so
            // other members' name/rating came back empty in prod
            // (#952). Names + trust signals come from the
            // get_trip_members RPC below.
            db
              .from('trip_participants')
              .select('*')
              .eq('trip_id', routeId)
              .order('user_id', { ascending: true }),
            // Latest 200 only: this poll runs every 2s, so an
            // unbounded history download grows forever (a scripted
            // participant at the 20/min cap inflates every member's
            // poll). Desc + id tiebreak, reversed below for display.
            // The meetup point renders separately in the header, so
            // system lines older than the window lose no meetup info.
            db
              .from('trip_messages')
              .select('*')
              .eq('trip_id', routeId)
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
              .limit(200),
          ]);

        if (tripResponse.error) throw tripResponse.error;
        if (participantsResponse.error) throw participantsResponse.error;
        if (messagesResponse.error) throw messagesResponse.error;
        if (!tripResponse.data) throw new Error('Trip not found');

        const nextTrip = tripResponse.data as unknown as Trip;
        const tripRow = asRecord(nextTrip);
        const meetupPointId = asText(tripRow.meetup_point_id);

        const [meetupResponse, membersResponse] = await Promise.all([
          meetupPointId
            ? db
                .from('campus_meetup_points')
                .select('id, campus_id, name, landmark_hint')
                .eq('id', meetupPointId)
                .maybeSingle()
            : Promise.resolve(null),
          // Member names (Taha, 2026-12-10): profile RLS hides other
          // members, so names come from the get_trip_members RPC.
          db.rpc('get_trip_members', { p_trip_id: routeId }),
        ]);

        if (!mountedRef.current || epoch !== identityEpochRef.current) return true;

        setTrip(nextTrip);
        tripLoadedRef.current = true;
        const memberNames = new Map<
          string,
          {
            full_name: string;
            faculty: string;
            avatar_key: string;
            rating_avg: number | string | null;
            rating_count: number | null;
            completed_driver_trips: number | null;
            student_verified: boolean | null;
            driver_verified: boolean | null;
            vehicle_verified: boolean | null;
          }
        >();
        if (membersResponse && !membersResponse.error && Array.isArray(membersResponse.data)) {
          for (const member of membersResponse.data as Array<Record<string, unknown>>) {
            const memberId = asText(member.user_id);
            if (memberId) {
              memberNames.set(memberId, {
                full_name: asText(member.full_name),
                faculty: asText(member.faculty),
                avatar_key: asText(member.avatar_key),
                rating_avg:
                  typeof member.rating_avg === 'number' ||
                  typeof member.rating_avg === 'string'
                    ? member.rating_avg
                    : null,
                rating_count:
                  typeof member.rating_count === 'number'
                    ? member.rating_count
                    : null,
                completed_driver_trips:
                  typeof member.completed_driver_trips === 'number'
                    ? member.completed_driver_trips
                    : null,
                student_verified:
                  typeof member.student_verified === 'boolean'
                    ? member.student_verified
                    : null,
                driver_verified:
                  typeof member.driver_verified === 'boolean'
                    ? member.driver_verified
                    : null,
                vehicle_verified:
                  typeof member.vehicle_verified === 'boolean'
                    ? member.vehicle_verified
                    : null,
              });
            }
          }
        }
        setParticipants(
          ((participantsResponse.data ?? []) as unknown as ParticipantRow[]).map(
            (participant) => {
              const row = asRecord(participant);
              const member = memberNames.get(asText(row.user_id));
              if (!member || !member.full_name) return participant;
              const existing = participantProfile(participant);
              return {
                ...row,
                user_profiles: {
                  ...existing,
                  full_name: member.full_name,
                  faculty: member.faculty || existing.faculty,
                  avatar_key: member.avatar_key || existing.avatar_key,
                  rating_avg: member.rating_avg,
                  rating_count: member.rating_count,
                  completed_driver_trips: member.completed_driver_trips,
                  student_verified: member.student_verified,
                  driver_verified: member.driver_verified,
                  vehicle_verified: member.vehicle_verified,
                },
              } as unknown as ParticipantRow;
            },
          ),
        );
        const nextMessages = [
          ...((messagesResponse.data ?? []) as unknown as MessageRow[]),
        ].reverse();
        setMessages(nextMessages);
        setOptimisticMessages((current) =>
          pruneConfirmedOptimistic(current, nextMessages),
        );
        setMeetup(
          meetupResponse && !meetupResponse.error && meetupResponse.data
            ? (meetupResponse.data as unknown as MeetupPoint)
            : null,
        );
        setError(null);
        return true;
      } catch (caughtError) {
        if (mountedRef.current && epoch === identityEpochRef.current) {
          const errorObject =
            typeof caughtError === 'object' && caughtError !== null
              ? (caughtError as { code?: unknown; message?: unknown })
              : null;
          const errorCode =
            typeof errorObject?.code === 'string' ? errorObject.code : '';
          const errorMessage =
            typeof errorObject?.message === 'string'
              ? errorObject.message
              : '';
          const outcome = classifyLobbyLoadError({
            tripLoaded: tripLoadedRef.current,
            errorCode,
            errorMessage,
          });
          if (outcome === 'notFound') {
            setError('ممكن الرحلة تكون اتلغت أو اللينك مش صح.');
          } else if (outcome === 'network') {
            // First load displayed nothing, so the refresh message's
            // «بنعرض آخر بيانات وصلتنا» clause is false here. The 2s poll keeps
            // auto-retrying, so «هنحاول تاني تلقائيًا» stays true.
            setError(
              'مش قادرين نحمّل بيانات الرحلة — اتأكد من النت وهنحاول تاني تلقائيًا.',
            );
          } else if (outcome === 'firstLoadGeneric') {
            // Same false-clause problem as the network branch: nothing is
            // on screen yet, so the refresh message must not claim stale
            // data is displayed. The 2s poll keeps auto-retrying.
            setError(
              'مش قادرين نحمّل بيانات الرحلة دلوقتي. هنحاول تاني تلقائيًا.',
            );
          } else {
            setError(
              'مش قادرين نحدّث بيانات الرحلة دلوقتي. بنعرض آخر بيانات وصلتنا وهنحاول تاني تلقائيًا.',
            );
          }
        }
        return false;
      } finally {
        fetchingRef.current = false;
        if (mountedRef.current && epoch === identityEpochRef.current) {
          setLoading(false);
        }
        if (refetchAfterInFlightRef.current && mountedRef.current) {
          refetchAfterInFlightRef.current = false;
          const queuedShowLoading = refetchShowLoadingRef.current;
          refetchShowLoadingRef.current = false;
          void fetchLobby(queuedShowLoading);
        }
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
    setError(null);
    setLoading(false);
  }, [isPreview, routeId]);

  // Shared poller (#939): this 2s poll is the heaviest in the app
  // (trip + participants + latest 200 messages). Healthy cadence
  // stays 2s; failures back off exponentially with jitter, offline /
  // hidden tabs make zero requests, and returning online / visible
  // refreshes immediately (queued if a fetch is still in flight).
  usePolling(() => fetchLobby(false, true), {
    intervalMs: 2000,
    enabled: !isPreview && !backendUnavailable && Boolean(routeId),
  });

  useEffect(() => {
    if (isPreview || backendUnavailable) return;

    if (!routeId) {
      setLoading(false);
      setError('لينك الرحلة مش واضح. ارجع لقائمة الرحلات وجرب تاني.');
      return;
    }

    void fetchLobby(true);
  }, [backendUnavailable, fetchLobby, isPreview, routeId]);

  // Cross-tab sign-out / account switch: clear the previous account's
  // identity, blocks and chat immediately, then re-resolve identity
  // (identityReloadKey) and refetch under the live session. The 2s
  // poll keeps running but its pre-change results are epoch-discarded.
  useAuthIdentityInvalidation(() => {
    identityEpochRef.current += 1;
    actionLockRef.current = null;
    blockLockRef.current = null;
    pickerLoadRef.current = null;
    pickerGenRef.current += 1;
    tripLoadedRef.current = false;
    setCurrentUserId('');
    setIdentityResolved(false);
    setBlockedIds(new Set());
    setTrip(null);
    setParticipants([]);
    setMessages([]);
    setOptimisticMessages([]);
    setMeetup(null);
    setAvatarUrls({});
    avatarFetchRef.current = {};
    setDraft('');
    setChatError(null);
    setJoinError(null);
    // The switch offer is per-account (home #1503 sibling): the switch
    // buttons render whenever canJoin, independent of joinError, so
    // left set the new account gets «بدّل للمشوار ده» / «ارجع لمشواري
    // الحالي» pointing at the previous account's active trip.
    setSwitchFromTripId(null);
    // Creator remove trio, same epoch boundary: removeParticipant's
    // finally is epoch-guarded, so a switch mid-RPC left
    // removePendingId stuck for a returning creator, and a persisted
    // removeArmedId let the first tap after an identity round-trip
    // execute the removal without the arming tap.
    setRemoveArmedId(null);
    setRemovePendingId(null);
    setRemoveError(null);
    // Waitlist state is per-account too: without this the previous
    // account's waiting/offered panel (countdown + accept/cancel)
    // renders for the new account until the 3s poll overwrites it.
    setWaitlistRow(null);
    setWaitlistPending(false);
    setWaitlistError(null);
    setLeaveArmed(false);
    setLeaveError(null);
    setLifecycleArmedFor(null);
    setLifecycleError(null);
    setLifecyclePending(false);
    if (lifecycleArmTimerRef.current !== null) {
      window.clearTimeout(lifecycleArmTimerRef.current);
      lifecycleArmTimerRef.current = null;
    }
    setBlockError(null);
    setMeetupMsg(null);
    // Busy flags + picker: the previous account's in-flight handlers
    // are epoch-guarded, so reset here or the new account inherits
    // stuck spinners / an open picker it never opened.
    setJoining(false);
    setLeavePending(false);
    setMeetupSaving(false);
    setBlockPendingId(null);
    setMeetupPickerOpen(false);
    setMeetupOptions([]);
    setError(null);
    setLoading(true);
    setIdentityReloadKey((key) => key + 1);
    void fetchLobby(true);
  });

  // Shared poller (#939): 3s waitlist cadence, failure backoff with
  // jitter, zero requests offline/hidden, no overlapping loads, and
  // an immediate refresh when the tab returns online/visible.
  usePolling(
    async () => {
      if (!db || !routeId || !currentUserId) return true;
      const epoch = identityEpochRef.current;
      // Opportunistic offer expiry (pg_cron is the other path).
      void db.rpc('expire_waitlist_offers').then(() => undefined, () => undefined);
      const { data, error } = await db
        .from('trip_waitlist')
        .select('status, offer_expires_at')
        .eq('trip_id', routeId)
        .eq('user_id', currentUserId)
        .in('status', ['waiting', 'offered'])
        .maybeSingle();
      if (epoch !== identityEpochRef.current) return true;
      if (error) return false;
      setWaitlistRow(
        data
          ? {
              status: String((data as { status?: unknown }).status ?? ''),
              offer_expires_at:
                ((data as { offer_expires_at?: string | null })
                  .offer_expires_at ?? null),
            }
          : null,
      );
      return true;
    },
    {
      intervalMs: 3000,
      immediate: true,
      enabled: Boolean(db && !isPreview && routeId && currentUserId),
    },
  );

  useEffect(() => {
    if (waitlistRow?.status !== 'offered') return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [waitlistRow?.status]);

  async function acceptWaitlistOffer() {
    if (!db || !routeId || waitlistPending) return;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setWaitlistPending(true);
    setWaitlistError(null);
    try {
      const { error } = await db.rpc('accept_waitlist_offer', {
        p_trip_id: routeId,
      });
      if (error) throw error;
      if (stale()) return;
      setWaitlistRow(null);
      haptic('join');
      await fetchLobby(false);
    } catch (e) {
      if (stale()) return;
      const message =
        e instanceof Error
          ? e.message
          : typeof e === 'object' && e !== null && 'message' in e
            ? String((e as { message?: unknown }).message ?? '')
            : String(e ?? '');
      setWaitlistError(
        /offer_expired|no_active_offer/i.test(message)
          ? 'العرض خلص والمكان راح للي بعدك. لسه تقدر تستنى لو فضي مكان تاني.'
          : 'معرفناش نكمّل الحجز دلوقتي. جرّب تاني بسرعة قبل ما العرض يخلص.',
      );
    } finally {
      if (!stale()) setWaitlistPending(false);
    }
  }

  async function cancelWaitlist() {
    if (!db || !routeId || waitlistPending) return;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setWaitlistPending(true);
    setWaitlistError(null);
    try {
      // PostgREST failures resolve as { error }, they do not throw:
      // discarding the result cleared the row on a failed cancel
      // (offline / expired session) while the server row stayed
      // waiting/offered and the offered hold never reached the next
      // waiter. 'not_waiting' data is still a success outcome.
      const { error } = await db.rpc('leave_waitlist', {
        p_trip_id: routeId,
      });
      if (error) throw error;
      if (!stale()) setWaitlistRow(null);
    } catch {
      if (!stale()) {
        setWaitlistError('معرفناش نلغي الانتظار دلوقتي. جرّب تاني.');
      }
    } finally {
      if (!stale()) setWaitlistPending(false);
    }
  }

  async function handleJoinTrip(replaceTripId: string | null = null) {
    if (!db || joining || !routeId) return;
    // Issue #812: name the connection before dispatching the join.
    if (isOffline()) {
      setJoinError(offlineActionMessage('نضمّك للرحلة'));
      return;
    }
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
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
        p_replace_trip_id: replaceTripId,
      });
      if (error) throw error;
      if (!stale()) haptic('join');
      if (!stale()) await fetchLobby(false);
    } catch (e) {
      if (stale()) return;
      // أخطاء PostgREST بتترمي ككائن خام مش Error، فبنقرأ الرسالة منه مباشرة.
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
      const genderPolicy = trip ? asText(asRecord(trip).gender_policy) : '';
      const genderPolicyMessage =
        genderPolicy === 'female_only'
          ? 'الرحلة دي بنات بس، فمش هينفع تنضم ليها.'
          : genderPolicy === 'male_only'
            ? 'الرحلة دي ولاد بس، فمش هينفع تنضم ليها.'
            : 'الرحلة دي مخصصة لنوع معيّن، فمش هينفع تنضم ليها.';
      const activeTripId = parseAlreadyActiveTripId(message);
      if (activeTripId) setSwitchFromTripId(activeTripId);
      if (/removed_from_trip/i.test(message)) {
        setJoinError('منظم المشوار شالك من الجروب ده، فمينفعش ترجعله. دوّر على مشوار تاني.');
        return;
      }
      setJoinError(
        activeTripId
          ? 'إنت حاجز في مشوار شغال دلوقتي، ومينفعش تحجز في مشوارين في نفس الوقت. تقدر تبدّل للمشوار ده على طول، أو ترجع لمشوارك الحالي.'
          : /driver_car_under_review/i.test(message)
          ? 'عربية السائق مش موثّقة دلوقتي، فمش هينفع تحجز مكان في المشوار ده. دوّر على مشوار تاني.'
          : /Unauthorized/i.test(message)
          ? 'انتهت جلستك. سجّل دخول من الأول وجرّب تاني.'
          : /not verified|temporarily restricted/i.test(message)
            ? 'حسابك لسه مش موثّق أو موقوف مؤقتًا عن الانضمام. تابع حالة التوثيق من ملفك الشخصي، ولو موقوف جرّب تاني بعد ما فترة الإيقاف تخلص.'
            : /Insufficient seats/i.test(message)
              ? 'المقاعد اكتملت خلاص — مفيش مكان فاضي في الرحلة دي.'
              : /no longer accepting/i.test(message)
                ? 'الرحلة دي قفلت ومبقتش بتقبل انضمام.'
              : /departure window has ended/i.test(message)
                ? 'وقت حجز المشوار ده خلص.'
                : /gender policy/i.test(message)
                  ? genderPolicyMessage
                  : /blocked user/i.test(message)
                    ? 'مش هينفع تنضم لمجموعة فيها حد حاظرك أو إنت حاظره.'
                    : /own trip/i.test(message)
                      ? 'دي رحلتك إنت أصلًا.'
                      : /already reserved/i.test(message)
                        ? 'إنت في المجموعة أصلًا.'
                        : 'معرفناش نضمّك للرحلة دلوقتي. جرّب تاني.',
      );
      if (/already reserved/i.test(message) && !stale()) {
        await fetchLobby(false);
      }
    } finally {
      if (actionLockRef.current === token) actionLockRef.current = null;
      if (!stale()) setJoining(false);
    }
  }

  async function openMeetupPicker() {
    if (!db || !trip || pickerLoadRef.current) return;
    const token = Symbol();
    pickerLoadRef.current = token;
    const gen = pickerGenRef.current;
    const epoch = identityEpochRef.current;
    const stale = () =>
      epoch !== identityEpochRef.current || gen !== pickerGenRef.current;
    setMeetupMsg(null);
    try {
    const campusId = asText(asRecord(trip).campus_id);
    const { data, error } = await db
      .from('campus_meetup_points')
      .select('id, name, landmark_hint')
      .eq('campus_id', campusId)
      .eq('is_active', true);
    if (stale()) return;
    if (error || !data) {
      setMeetupMsg('معرفناش نحمّل نقاط التجمع. جرّب تاني.');
      return;
    }
    // Taha's order (2026-12-10), Arabic points only.
    const order = ['الكافتيريا', 'بوابة 3', 'بوابة 1', 'هندسة', 'صيدلة', 'بزنس', 'علاج'];
    setMeetupOptions(
      (data as unknown as Array<{ id: string; name: string; landmark_hint: string }>).sort(
        (a, b) => order.indexOf(a.name) - order.indexOf(b.name),
      ),
    );
    setMeetupPickerOpen(true);
    } finally {
      if (pickerLoadRef.current === token) pickerLoadRef.current = null;
    }
  }

type LobbyLoadErrorOutcome =
  | 'notFound'
  | 'network'
  | 'firstLoadGeneric'
  | 'refresh';

// Pure classifier for the fetchLobby catch (PR #78/#82 family): on first
// load the screen is empty, so no message may claim stale data is being
// shown. PGRST116 / 'Trip not found' means the trip is gone or unreadable;
// a 22P02 / uuid-syntax error means the link itself is malformed (a
// non-UUID route id — .eq('id', ...) on the UUID PK returns 400
// «invalid input syntax for type uuid», e.g. /trips/abc/lobby); both get
// the existing not-found copy. A network failure gets the honest no-data
// message. Any other first-load error (e.g. a transient PostgREST 500)
// gets a first-load generic without the «بنعرض آخر بيانات وصلتنا» clause —
// the 2s poll keeps auto-retrying, so «هنحاول تاني تلقائيًا» stays true.
// After a successful load the refresh message stays: stale data IS on screen.
function classifyLobbyLoadError(args: {
  tripLoaded: boolean;
  errorCode: string;
  errorMessage: string;
}): LobbyLoadErrorOutcome {
  if (
    !args.tripLoaded &&
    (args.errorCode === 'PGRST116' ||
      args.errorCode === '22P02' ||
      /trip not found/i.test(args.errorMessage) ||
      /invalid input syntax for type uuid/i.test(args.errorMessage))
  )
    return 'notFound';
  if (
    !args.tripLoaded &&
    /fetch|network|failed to fetch/i.test(
      `${args.errorCode} ${args.errorMessage}`,
    )
  )
    return 'network';
  if (!args.tripLoaded) return 'firstLoadGeneric';
  return 'refresh';
}

type MeetupPointZeroRowOutcome = 'session' | 'generic' | 'status';

// Pure classifier for the saveMeetupPoint 0-row branch (oracle pattern,
// PRs #55/#56/#57/#65): a guarded update returns 0 rows with no error
// when the session expired / the account switched after mount
// (trips_update_creator USING creator_id = current_auth_user_id() fails),
// when the status guard rejects a trip that left matching/locked, or for
// any other reason the row could not be written. The oracle re-read
// (id, status) plus the live session splits them (PR #56 pattern): a
// non-matching/non-locked oracle status proves the status outcome, not
// the row's mere presence. For a 'matching' trip the oracle row is still
// readable as anon and returns status 'matching', so it falls through to
// the live-session split — only a live session id that is null/different
// from the mount-time id proves the session is gone (PR #63 lesson,
// PR #65 fix in this file).
function classifyMeetupPointZeroRows(args: {
  oracleReadFailed: boolean;
  oracleRowExists: boolean;
  oracleStatus: string | null;
  tripMode: string;
  liveSessionUserId: string | null;
  mountUserId: string;
}): MeetupPointZeroRowOutcome {
  if (args.oracleReadFailed) return 'generic';
  if (
    args.oracleRowExists &&
    args.oracleStatus !== null &&
    !canChangeMeetupPoint({
      status: args.oracleStatus,
      tripMode: args.tripMode,
      isCreator: true,
    })
  )
    return 'status';
  if (
    args.liveSessionUserId === null ||
    args.liveSessionUserId !== args.mountUserId
  )
    return 'session';
  return 'generic';
}

type BlockToggleOutcome = 'markBlocked' | 'session' | 'generic';

// Pure classifier for the toggleBlock catch (oracle pattern, PRs #55/#56/#57/#65/#69):
// the block-insert duplicate branch (PR #26: 23505 || WRITE_CONFLICT || /duplicate|unique|conflict/i)
// treats any write conflict as "already blocked", but a session expiring after mount fails
// user_blocks_insert_own WITH CHECK (blocker_id = current_auth_user_id()) and the Data API folds
// the RLS rejection into WRITE_CONFLICT — so the catch would mark the target blocked locally
// although no row exists server-side. The same expiry in the unblock direction makes the
// delete return 0 rows ('unblock matched 0 rows') although the block is still active.
// The oracle re-read of the (blocker_id, blocked_id) row plus the live session splits them
// (PR #56 pattern): a returned row proves the genuine two-tab duplicate / still-active block;
// a missing row plus a dead/different live session proves the session case (user_blocks rows
// are deleted only by the blocker themselves, and user_blocks_select_own is the only SELECT
// policy, so an expired session cannot read the row — the PR #63 anon-readable trap does not
// apply here). Oracle-read failure keeps the existing behavior.
function classifyBlockToggleError(args: {
  isDuplicate: boolean;
  isUnblockZeroRows: boolean;
  oracleReadFailed: boolean;
  oracleRowExists: boolean;
  liveSessionUserId: string | null;
  mountUserId: string;
}): BlockToggleOutcome {
  const sessionDead =
    args.liveSessionUserId === null ||
    args.liveSessionUserId !== args.mountUserId;
  if (args.isDuplicate) {
    if (args.oracleRowExists) return 'markBlocked';
    if (!args.oracleReadFailed && sessionDead) return 'session';
    return 'markBlocked';
  }
  if (!args.oracleReadFailed && !args.oracleRowExists && sessionDead)
    return 'session';
  return 'generic';
}

type SendMessageWriteConflictOutcome = 'notParticipant' | 'session' | 'generic';

// Pure classifier for the sendMessage WRITE_CONFLICT branch (oracle pattern,
// PRs #55/#56/#57/#65/#69/#75/#87): the insert RLS policy
// trip_messages_insert_active_participant (migration 20261209203000:
// sender_id = current_auth_user_id() AND check_trip_participant(..., [
// 'confirmed','arrived_meetup','boarded'])) rejects not only a sender who
// is no longer an active participant, but also an expired session
// (current_auth_user_id() is NULL) and an account switch after mount
// (sender_id is the mount-time id, != live uid) — the Data API folds all
// three into WRITE_CONFLICT. PR #51's comment claimed no-longer-participant
// was the only reachable cause; that is now proven incomplete. The oracle
// re-read of the own participant row (status) plus the live session splits
// them (PR #56 pattern): a row in a terminal status (cancelled/completed/
// no_show) proves the genuine no-longer-participant case — 'requested'
// has no writer in src or migrations, so the only other live statuses are
// the policy's own active set; a still-active row (or an unreadable one —
// the PR #63 anon-readable trap: a matching trip's row stays readable
// without a valid session) falls through to the live-session split, and
// only a dead/different live session proves the session case. An oracle
// read failure keeps the honest generic retry (PR #52 rule — the
// live-session read is untrustworthy while the network may be down).
function classifySendMessageWriteConflict(args: {
  oracleReadFailed: boolean;
  oracleRowExists: boolean;
  oracleStatus: string | null;
  liveSessionUserId: string | null;
  mountUserId: string;
}): SendMessageWriteConflictOutcome {
  if (args.oracleReadFailed) return 'generic';
  if (
    args.oracleRowExists &&
    args.oracleStatus !== null &&
    !['confirmed', 'arrived_meetup', 'boarded'].includes(args.oracleStatus)
  )
    return 'notParticipant';
  if (
    args.liveSessionUserId === null ||
    args.liveSessionUserId !== args.mountUserId
  )
    return 'session';
  return 'generic';
}

  async function saveMeetupPoint(pointId: string) {
    if (!db || meetupSaving || !routeId) return;
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setMeetupSaving(true);
    setMeetupMsg(null);
    try {
      // Verify a row actually changed — a bare update hides 0-row failures.
      const tripMode = asText(asRecord(trip).trip_mode);
      const editableStatuses =
        tripMode === 'rider_split'
          ? ['matching', 'locked', 'boarding', 'in_progress']
          : ['matching', 'locked'];
      const { data, error } = await db
        .from('trips')
        .update({ meetup_point_id: pointId })
        .eq('id', routeId)
        .in('status', editableStatuses)
        .select('id');
      if (error) throw error;
      if (stale()) return;
      if (!data || data.length === 0) {
        // 0 rows, no error: either the session expired after mount
        // (trips_update_creator RLS fails with 0 rows, no error; identity
        // is mount-only — currentUserId is set once at mount and
        // fetchLobby never re-resolves it), the status guard rejected a
        // trip that left matching/locked, or the row could not be written
        // for another reason. Re-read the trip row (id, status) as an
        // oracle (PR #65 pattern): its status identifies a status change,
        // and the live session splits the rest. The oracle query
        // succeeding proves the network works, so a live-session read is
        // meaningful here (PR #52 rule — never a bare session check in a
        // catch, since getSessionUser() returns null on any error).
        const oracle = await db
          .from('trips')
          .select('id, status')
          .eq('id', routeId)
          .maybeSingle();
        const liveUser = await getSessionUser();
        const outcome = classifyMeetupPointZeroRows({
          oracleReadFailed: !!oracle.error,
          oracleRowExists: !oracle.error && !!oracle.data,
          oracleStatus:
            !oracle.error && oracle.data
              ? asText((oracle.data as { status?: unknown }).status)
              : null,
          tripMode,
          liveSessionUserId: liveUser?.id ?? null,
          mountUserId: currentUserId,
        });
        if (stale()) return;
        if (outcome === 'status') {
          setMeetupMsg(
            'حالة الرحلة اتغيرت، فمش هينفع تغيّر نقطة التجمع دلوقتي.',
          );
          await fetchLobby(false);
          return;
        }
        if (outcome === 'session') {
          setMeetupMsg(
            'انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.',
          );
          return;
        }
        throw new Error('no row updated');
      }
      if (stale()) return;
      pickerGenRef.current += 1;
      setMeetupPickerOpen(false);
      setMeetupMsg('نقطة التجمع اتحدّثت هنا.');
      await fetchLobby(false);
    } catch {
      if (!stale()) setMeetupMsg('معرفناش نغيّر نقطة التجمع. جرّب تاني.');
    } finally {
      if (actionLockRef.current === token) actionLockRef.current = null;
      if (!stale()) setMeetupSaving(false);
    }
  }

  // Issue #938: optimistic send. The bubble appears immediately with
  // a pending state, the draft clears at once, and the next message
  // can be sent while this one is in flight — send no longer takes
  // actionLockRef (join/leave/meetup-save keep it; a send racing a
  // leave is rejected by RLS and lands as a failed bubble with the
  // not-a-participant text). The client-generated UUID is the row
  // id, so confirmation, the 2s poll, and a manual retry after an
  // ambiguous failure all reconcile on one identity — no duplicates.
  async function sendMessage(
    body: string,
    messageType: 'text' | 'quick_status',
    retryEntry?: OptimisticMessage,
  ) {
    // Bidi/control marks in a chat body visually reorder what other
    // members read (price/meetup spoofing); strip at write, DB
    // CHECK behind it (migration 20261221010000).
    const cleanBody = stripInvisibleControls(body).trim();
    if (!cleanBody || !trip) return;
    if (retryEntry && retryEntry.status === 'pending') return;
    // Same-tick double-tap on retry: the render closure still shows
    // 'failed', so the in-flight set is the synchronous guard.
    if (retryEntry && optimisticInFlightRef.current.has(retryEntry.id))
      return;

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

    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setChatError(null);

    if (isPreview || !db) {
      setMessages((current) => [
        ...current,
        makeLocalMessage(currentTripId, senderId, messageType, cleanBody),
      ]);
      if (messageType === 'text') setDraft('');
      return;
    }

    const entry: OptimisticMessage = retryEntry
      ? { ...retryEntry, status: 'pending', errorText: null }
      : {
          id: globalThis.crypto.randomUUID(),
          trip_id: currentTripId,
          sender_id: senderId,
          message_type: messageType,
          body: cleanBody,
          created_at: new Date().toISOString(),
          status: 'pending',
          errorText: null,
          seq: (optimisticSeqRef.current += 1),
        };
    // Keep the reader pinned to the latest message only when they
    // were already near the bottom; never yank the page otherwise.
    // The shell scrolls inside #app-scroll (window never scrolls),
    // and the messages area is its own scroller (#1557).
    const appScroll = document.getElementById('app-scroll');
    const nearBottom = appScroll
      ? appScroll.scrollTop + appScroll.clientHeight >=
        appScroll.scrollHeight - 240
      : true;
    setOptimisticMessages((current) =>
      retryEntry
        ? markOptimistic(current, entry.id, 'pending', null)
        : [...current, entry],
    );
    if (messageType === 'text' && !retryEntry) setDraft('');
    if (nearBottom) {
      requestAnimationFrame(() => {
        const chatEl = chatScrollRef.current;
        if (chatEl) chatEl.scrollTop = chatEl.scrollHeight;
        appScroll?.scrollTo({
          top: appScroll.scrollHeight,
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)')
            .matches
            ? 'auto'
            : 'smooth',
        });
      });
    }

    optimisticInFlightRef.current.add(entry.id);
    const fail = (errorText: string) => {
      if (stale()) return;
      setOptimisticMessages((current) =>
        markOptimistic(current, entry.id, 'failed', errorText),
      );
    };

    try {
      const { data, error: insertError } = await db
        .from('trip_messages')
        .insert({
          id: entry.id,
          trip_id: currentTripId,
          sender_id: senderId,
          message_type: messageType,
          body: cleanBody,
        })
        .select('*')
        .single();

      if (insertError) throw insertError;
      if (stale()) return;
      // Quiet confirmation: swap the optimistic bubble for the real
      // row in place — no full lobby refetch, no scroll jump. If the
      // poll already delivered the row, confirmMessage dedupes by id.
      if (data) {
        setMessages((current) =>
          confirmMessage(current, data as unknown as MessageRow),
        );
      }
      setOptimisticMessages((current) => removeOptimistic(current, entry.id));
    } catch (e) {
      // أخطاء PostgREST بتترمي ككائن خام مش Error، فبنقرأ الـcode والرسالة
      // منه مباشرة. WRITE_CONFLICT هنا ممكن ييجي من رفض RLS
      // (trip_messages_insert_active_participant: الـsender لازم يكون مشارك
      // نشط)، أو فشل الـFK، أو — مع الـid اللي العميل بيولّده — تكرار PK
      // لو إعادة المحاولة حصلت بعد ما الإدخال الأصلي وصل فعلًا؛ في الحالة
      // الأخيرة الـpoll هيجيب الصف الحقيقي بنفس الـid والفقاعة المؤقتة
      // هتتشال لوحدها. والسبب ممكن يكون إني مبقتش مشارك نشط (زي الخروج
      // من تاب تاني جوه نافذة الـpoll)، أو إن الجلسة انتهت / الحساب اتبدّل
      // بعد الـmount (الـsender_id هو id الـmount، فلازم يساوي الـuid الحي)
      // — ففرع الـWRITE_CONFLICT بيفصلهم بـ oracle + live-session split
      // (نمط PR #75/#87 في نفس الملف). في حالة «مبقتش مشارك» بس بنحدّث
      // حالة اللوبي عشان الصندوق يتقفل بدل ما يفضل شكله شغال.
      // كل تصنيف بيظهر كنص واضح على الفقاعة نفسها مع زر إعادة محاولة
      // يدوي — مفيش إعادة تلقائية صامتة.
      if (stale()) return;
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
      // DB guard (migration 20261211193500): 20 messages/60s per sender
      // raises message_rate_limited (23514) — honest wait message, not the
      // generic retry.
      if (/trip_chat_closed/i.test(message)) {
        fail('الشات اتقفل دلوقتي — يمكن الرحلة خلصت أو اتلغت أو وقت التحرك عدى. بنحدّث حالة الرحلة هنا.');
        void fetchLobby(false);
      } else if (/message_rate_limited/i.test(message)) {
        fail('وصلت لحد ٢٠ رسالة في آخر دقيقة في كل رحلاتك (الردود السريعة بتتحسب منهم). استنى ثواني وجرّب تاني.');
      } else if (code === "WRITE_CONFLICT") {
        // Session expiry / account switch after mount fails the same RLS
        // policy (sender_id must equal the LIVE uid) and folds into the
        // same WRITE_CONFLICT — the old code blamed "no longer a
        // participant" for all three. Split them with the participant-row
        // oracle + live-session read (PR #75/#87 pattern in this file).
        // The oracle round-trip proves the network works, so the
        // live-session read is meaningful here (PR #52 rule).
        let outcome: SendMessageWriteConflictOutcome = 'generic';
        if (db) {
          const oracle = await db
            .from('trip_participants')
            .select('status')
            .eq('trip_id', currentTripId)
            .eq('user_id', currentUserId)
            .maybeSingle();
          const liveUser = await getSessionUser();
          outcome = classifySendMessageWriteConflict({
            oracleReadFailed: !!oracle.error,
            oracleRowExists: !oracle.error && !!oracle.data,
            oracleStatus:
              !oracle.error && oracle.data
                ? asText((oracle.data as { status?: unknown }).status)
                : null,
            liveSessionUserId: liveUser?.id ?? null,
            mountUserId: currentUserId,
          });
        }
        if (stale()) return;
        if (outcome === 'session') {
          fail(
            'انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.',
          );
        } else if (outcome === 'notParticipant') {
          fail(
            'مبقتش مشارك نشط في الرحلة دي، فمش هينفع تبعت رسائل. بنحدّث حالة الرحلة هنا.',
          );
          void fetchLobby(false);
        } else {
          fail('الرسالة ماتبعتتش. جرّب تاني.');
        }
      } else if (/fetch|network|failed to fetch/i.test(message)) {
        fail('الرسالة ماتبعتتش. اتأكد من النت وجرب تاني.');
      } else {
        fail('الرسالة ماتبعتتش. جرّب تاني.');
      }
    } finally {
      optimisticInFlightRef.current.delete(entry.id);
    }
  }

  // Round 20: a rider who changes plans had no way out — the seat stayed
  // reserved (and counted) forever. The RPC restores the seat while the
  // trip is still matching and re-opens the rider's intent for matching.
  async function leaveTrip() {
    if (!trip || leavePending || !db) return;
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    pickerGenRef.current += 1;

    const tripRow = asRecord(trip);
    const currentTripId = asText(tripRow.id) || routeId;

    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setLeavePending(true);
    setLeaveError(null);

    try {
      const { error: rpcError } = await db.rpc('leave_trip', {
        p_trip_id: currentTripId,
      });

      if (rpcError) throw rpcError;

      // A left; if the account already switched, B must not be
      // navigated away by A's completed leave.
      if (!stale()) router.push('/trips/mine');
    } catch (e) {
      // أخطاء PostgREST بتترمي ككائن خام مش Error، فبنقرأ الرسالة منه مباشرة.
      if (stale()) return;
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message?: unknown }).message ?? "")
            : String(e ?? "");
setLeaveError(
        /trip_not_open/i.test(message)
          ? 'حالة الرحلة اتغيّرت ومينفعش تخرج دلوقتي.'
          : /not_a_member/i.test(message)
            ? 'مبقيتش عضو نشط في الرحلة دي.'
            : /trip_not_found/i.test(message)
              ? 'الرحلة دي مش موجودة خلاص.'
              : /not_authenticated/i.test(message)
                ? 'انتهت جلستك. سجّل دخول من الأول وجرّب تاني.'
                : asText(tripRow.creator_id) === currentUserId && currentUserId !== ''
                ? 'معرفناش نخرّجك من الجروب دلوقتي. جرّب تاني.'
                : 'معرفناش نلغي حجزك دلوقتي. جرّب تاني.',
      );
      setLeaveArmed(false);
    } finally {
      if (actionLockRef.current === token) actionLockRef.current = null;
      if (!stale()) setLeavePending(false);
    }
  }

  async function advanceTripLifecycle() {
    if (!trip || lifecyclePending) return;
    const tripRowNow = asRecord(trip);
    const currentStatus = asText(tripRowNow.status) || 'matching';
    const endMs = Date.parse(asText(tripRowNow.departure_window_end));
    const step = tripLifecycleStep(
      currentStatus,
      Number.isFinite(endMs) && endMs < Date.now(),
      asText(tripRowNow.trip_mode),
    );
    if (!step) return;
    if (lifecycleArmedFor !== currentStatus) {
      setLifecycleArmedFor(currentStatus);
      setLifecycleError(null);
      if (lifecycleArmTimerRef.current !== null) {
        window.clearTimeout(lifecycleArmTimerRef.current);
      }
      lifecycleArmTimerRef.current = window.setTimeout(() => {
        lifecycleArmTimerRef.current = null;
        setLifecycleArmedFor((armed) =>
          armed === currentStatus ? null : armed,
        );
      }, 6000);
      return;
    }
    if (lifecycleArmTimerRef.current !== null) {
      window.clearTimeout(lifecycleArmTimerRef.current);
      lifecycleArmTimerRef.current = null;
    }
    setLifecycleArmedFor(null);
    if (isPreview) {
      setTrip((current) =>
        current ? { ...current, status: step.next } : current,
      );
      return;
    }
    if (!db) return;
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setLifecyclePending(true);
    setLifecycleError(null);
    try {
      // Status predicate is the enforcement: a stale tab (or the meetup
      // auto-start) moving the trip first makes this match 0 rows, and
      // the trigger silently pins invalid jumps — never claim success
      // without the row-count proof.
      const { data, error: updateError } = await db
        .from('trips')
        .update({ status: step.next })
        .eq('id', asText(tripRowNow.id) || routeId)
        .eq('status', currentStatus)
        .select('id');
      if (updateError) throw updateError;
      if ((data?.length ?? 0) !== 1) {
        if (!stale()) {
          setLifecycleError('حالة الرحلة اتغيّرت من مكان تاني. حدّثنا الحالة قدامك.');
          void fetchLobby(false);
        }
        return;
      }
      if (!stale()) {
        setTrip((current) =>
          current ? { ...current, status: step.next } : current,
        );
        // Gemini nav spec: ending the trip lands the creator on the
        // cash/rating summary, not stranded in a closed lobby.
        if (step.next === 'completed') {
          // Student groups: no fare calculator/rating — back home.
          // Driver trips keep the cash/ratings summary.
          router.push(
            asText(tripRowNow.trip_mode) === 'driver_carpool'
              ? `/trips/${encodeURIComponent(asText(tripRowNow.id) || routeId)}/summary`
              : '/home',
          );
          return;
        }
        void fetchLobby(false);
      }
    } catch (caught) {
      if (!stale()) {
        // Becoming live while active on another live trip is blocked
        // server-side (20261220100000 creator, 20261220110000 any
        // member); name it instead of the generic retry text. The
        // member copy does not say who (no cross-trip history leak);
        // the creator can remove that member or wait, then retry.
        const message =
          caught instanceof Error
            ? caught.message
            : asText((caught as { message?: unknown } | null)?.message);
        setLifecycleError(
          /member already has an active trip/i.test(message)
            ? 'في عضو في الجروب عنده رحلة شغالة دلوقتي، فمش هنقدر نشغّل الرحلة دي — شيل العضو ده من الجروب أو استنى لما رحلته التانية تخلص.'
            : /already have an active trip/i.test(message)
              ? 'عندك رحلة شغالة دلوقتي — اخرج من الجروب الحالي الأول عشان تقدر تشغّل الرحلة دي.'
              : 'معرفناش نحدّث حالة الرحلة دلوقتي. جرّب تاني.',
        );
      }
    } finally {
      if (actionLockRef.current === token) actionLockRef.current = null;
      if (!stale()) setLifecyclePending(false);
    }
  }

  // Hide messages from users I blocked — from my view only. Blocking does
  // not remove them for others or stop them sending (server-side
  // enforcement is out of scope); system announcements always stay visible.
  const visibleMessages = mergeOptimisticMessages(
    messages,
    optimisticMessages,
  ).filter((message) => {
    const row = asRecord(message);
    const messageType = asText(row.message_type) || 'text';
    const senderId = asText(row.sender_id);
    return messageType === 'system' || !blockedIds.has(senderId);
  });
  // Lobby redesign (#1537): the chat is the page — full-height inner
  // scroller showing every visible message, pinned to the newest.
  const displayedMessages = visibleMessages;
  const visibleMessageCount = visibleMessages.length;
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [visibleMessageCount]);

  if (!trip) {
    return (
      <main dir="rtl" aria-labelledby={loading ? undefined : "lobby-empty-heading"} className="bg-[var(--fs-bg)] px-4 pb-28 pt-6 text-[14px] leading-relaxed text-[var(--fs-text)]">
        <div className="mx-auto max-w-[430px]">
          {loading ? (
            <div className="space-y-3" role="status" aria-busy="true" aria-label="بنجهّز الرحلة">
              <div className="fs-card space-y-3 rounded-[20px] p-5">
                <div className="fs-skeleton h-7 w-2/3" />
                <div className="fs-skeleton h-4 w-1/2" />
                <div className="flex flex-nowrap gap-3 pt-1">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="fs-skeleton aspect-square w-full max-w-12 shrink-0 !rounded-full" />
                  ))}
                </div>
              </div>
              <div className="fs-skeleton h-40 w-full rounded-[20px]" />
              <p className="pt-1 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">بنجهّز الرحلة…</p>
            </div>
          ) : (
            <div className="fs-card rounded-[20px] p-6 text-center">
              <h1 id="lobby-empty-heading" className="text-[20px] font-bold leading-[1.35]">الرحلة مش ظاهرة قدامنا</h1>
              <p className="mx-auto mt-2 max-w-md text-[14px] leading-6 text-[var(--fs-text-muted)]">
                {error ?? 'ممكن الرحلة تكون اتلغت أو اللينك مش صح.'}
              </p>
              {routeId && !isPreview && !backendUnavailable && (
                <button
                  type="button"
                  onClick={() => void fetchLobby(true)}
                  className="tap mt-5 flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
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

  const status = asText(tripRow.status) || 'matching';
  // Nothing auto-expires a trip: an old matching/locked trip keeps its
  // status forever past departure_window_end, while Home/mine already
  // treat it as past and reserve_trip_seat rejects the join server-side
  // ('Trip departure window has ended'). Mirror that here so the lobby
  // never offers a join (or a live-tracking share) that cannot work.
  // boarding/in_progress legitimately run past the window. A missing or
  // unparseable window never blocks (the server still guards). The 2s
  // visible-tab poll keeps this render-time check fresh.
  const windowEndMs = Date.parse(asText(tripRow.departure_window_end));
  const windowEnded = Number.isFinite(windowEndMs) && windowEndMs < Date.now();
  const tripExpired =
    windowEnded && (status === 'matching' || status === 'locked');
  const destination = asText(tripRow.destination_label) || 'الوجهة لسه بتتحدد';
  // Gemini nav spec: status pill + departure time in the lobby header
  // for creator and riders alike (riders previously saw neither).
  const statusLabel = tripExpired
    ? 'وقت التحرك عدى'
    : status === 'matching'
      ? 'بنلمّ الركاب'
      : status === 'locked'
        ? 'الحجز قفل'
        : status === 'boarding'
          ? 'التجمع بدأ'
          : status === 'in_progress'
            ? 'جارية دلوقتي'
            : status === 'completed'
              ? 'خلصت'
              : status === 'cancelled'
                ? 'اتلغت'
                : 'حالة الرحلة مش ظاهرة';
  const departureStartMs = Date.parse(asText(tripRow.departure_window_start));
  const departureTimeLabel = Number.isFinite(departureStartMs)
    ? (() => {
        const start = new Date(departureStartMs);
        const cairoDay = (date: Date) =>
          new Intl.DateTimeFormat('en-CA', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            timeZone: 'Africa/Cairo',
          }).format(date);
        const time = new Intl.DateTimeFormat('ar-EG', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'Africa/Cairo',
        }).format(start);
        // Time alone reads as today; a trip on another Cairo day must
        // name its date or the header promises the wrong departure.
        if (cairoDay(start) === cairoDay(new Date())) return time;
        const day = new Intl.DateTimeFormat('ar-EG', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          timeZone: 'Africa/Cairo',
        }).format(start);
        return `${day}، ${time}`;
      })()
    : null;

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
  // Chat RLS only allows confirmed/arrived_meetup/boarded; completed/no_show
  // passed isActiveParticipantRow and left a composer that always failed.
  // The DB guard (20261217093000) also closes chat once the trip ends:
  // boarding/in_progress always open, matching/locked only while the
  // departure window is open, cancelled/completed/expired closed --
  // mirror it here so the composer never invites a doomed send.
  const chatTripOpen =
    status === 'boarding' ||
    status === 'in_progress' ||
    ((status === 'matching' || status === 'locked') &&
      Number.isFinite(windowEndMs) &&
      windowEndMs > Date.now());
  // trip_chat_closed fires for cancelled/completed/expired alike, so
  // «الرحلة خلصت» alone mislabels a cancelled or timed-out trip.
  const chatClosedLabel =
    status === 'cancelled'
      ? 'الشات اتقفل عشان الرحلة اتلغت.'
      : status === 'completed'
        ? 'الشات اتقفل عشان الرحلة خلصت.'
        : tripExpired
          ? 'الشات اتقفل عشان وقت التحرك عدى.'
          : (status === 'matching' || status === 'locked') &&
              !Number.isFinite(windowEndMs)
            ? 'الشات مقفول عشان وقت التحرك مش متحدد للرحلة دي.'
            : 'الشات مقفول دلوقتي.';
  const canChat =
    isPreview ||
    (chatTripOpen &&
      currentUserId !== '' &&
      ownParticipant !== null &&
      ['confirmed', 'arrived_meetup', 'boarded'].includes(
        asText(asRecord(ownParticipant).status),
      ));
  // #1460: student-group members/admin can always leave a non-terminal
  // group; driver-trip exit remains matching/locked (see canLeaveTrip).
  const ownBoarded =
    ownParticipant !== null &&
    asText(asRecord(ownParticipant).status) === 'boarded';
  const activeRiders = activeParticipants.filter(
    (participant) => asText(asRecord(participant).user_id) !== creatorId,
  );
  const allRidersBoarded =
    activeRiders.length > 0 &&
    activeRiders.every(
      (participant) => asText(asRecord(participant).status) === 'boarded',
    );
  const canLeave = canLeaveTrip({
    status,
    tripMode: asText(tripRow.trip_mode),
    isCreator: false,
    hasActiveParticipant: ownActiveParticipant !== null,
    isPreview,
  });

  const availableSeats = Math.max(
    0,
    Math.round(asNumber(tripRow.seats_available, 0)),
  );
  // Joining from the trip page itself: /home cards link here, and
  // reserve_trip_seat used to be reachable only through /matches — the
  // lobby was a dead end for a verified student who had not joined yet.
  // The creator is excluded: reserve_trip_seat rejects their own trip
  // ('Cannot reserve a seat on your own trip' → «دي رحلتك إنت أصلًا.»),
  // so without this the button renders as a guaranteed dead-end on an
  // orphan trip (creator_id set, no active participant row — the two-step
  // creation's participant insert + cleanup delete both failed) that the
  // creator can still open from /trips/mine.
  const canJoin =
    !isPreview &&
    !isCreator &&
    currentUserId !== '' &&
    ownActiveParticipant === null &&
    status === 'matching' &&
    !windowEnded &&
    availableSeats > 0;
  // A guest opening a shared invite link (#829) sees the trip header
  // (anon RLS reads matching trips) but no roster/chat and, until
  // now, no way in: the header sign-in link dropped the trip. Offer
  // sign-in that returns to this lobby, only while joining is
  // actually possible and only once identity is known to be a guest.
  const showGuestJoinPrompt =
    !isPreview &&
    identityResolved &&
    currentUserId === '' &&
    status === 'matching' &&
    !windowEnded &&
    availableSeats > 0;

  // Member slots (Taha, 2026-12-10): every group is at most 4 seats —
  // shown as avatar slots in the top info bar; the chat is the page.
  const memberSlots: Array<{
    key: string;
    name: string;
    userId: string;
    isHost: boolean;
    extra: boolean;
    status: string;
  }> = [];
  for (const participant of activeParticipants) {
    const row = asRecord(participant);
    const profile = participantProfile(participant);
    const name = asText(profile.full_name) || 'طالب معانا';
    const userId = asText(row.user_id);
    const seats = Math.max(1, participantSeats(participant));
    for (let seatIndex = 0; seatIndex < seats; seatIndex += 1) {
      memberSlots.push({
        key: `${userId || name}-${seatIndex}`,
        name,
        userId,
        isHost: userId !== '' && userId === creatorId,
        extra: seatIndex > 0,
        status: asText(row.status),
      });
    }
  }
  // Empty places = seats_available in both modes: on a driver trip
  // total_seats counts passenger seats only and the driver's own slot
  // (seats_reserved=1, never decremented from seats_available) must not
  // eat one — subtracting member slots undercounted by one.
  const emptySlots = availableSeats;
  const memberSheetSlot =
    memberSheetId === null
      ? null
      : (memberSlots.find(
          (slot) => !slot.extra && slot.userId === memberSheetId,
        ) ?? null);
  // Driver trust card (#952): the creator's profile in a driver trip.
  const driverParticipant =
    asText(tripRow.trip_mode) === 'driver_carpool'
      ? activeParticipants.find(
          (participant) =>
            asText(asRecord(participant).user_id) === creatorId,
        ) ?? null
      : null;
  const driverProfile = driverParticipant
    ? participantProfile(driverParticipant)
    : null;
  // Gemini strong round 7: «مغادرة الجروب» must be visible without
  // scrolling — same two-tap leave in the header pill and at the chat
  // bottom. Preview seeds the driver (creator) state, so the exit
  // shows there too; leaveTrip no-ops without a backend.
  const creatorLeaveEligible = canLeaveTrip({
    status,
    tripMode: asText(tripRow.trip_mode),
    isCreator,
    hasActiveParticipant: ownActiveParticipant !== null,
    isPreview,
  });
  const showLeave = creatorLeaveEligible || canLeave;
  const showMeetupChange = canChangeMeetupPoint({
    status,
    tripMode: asText(tripRow.trip_mode),
    isCreator,
    isPreview,
  });
  const onLeaveTap = () => {
    if (leaveArmed) {
      void leaveTrip();
    } else {
      setLeaveArmed(true);
    }
  };
  // Gemini polish: host = brand orange + ring; riders = calm teal-soft.
  const avatarColors = [
    'border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]',
  ];
  // Lobby redesign (#1537): one lifecycle step object drives the
  // menu's «اقفل الحجز» item and the compact CTA for later steps;
  // the safety gate is shared by the header shield and the driver
  // family-share card below.
  const lifecycleStep = isCreator
    ? tripLifecycleStep(status, windowEnded, asText(tripRow.trip_mode))
    : null;
  const showSafety =
    (isPreview ||
      isCreator ||
      (ownParticipant !== null &&
        ['confirmed', 'arrived_meetup', 'boarded'].includes(
          asText(asRecord(ownParticipant).status),
        ))) &&
    !tripExpired;
  const shareInput = {
    tripId: asText(tripRow.id) || routeId,
    destinationLabel: asText(tripRow.destination_label),
    departureWindowStart: asText(tripRow.departure_window_start),
    departureWindowEnd: asText(tripRow.departure_window_end),
    status,
    seatsAvailable: availableSeats,
    genderPolicy: asText(tripRow.gender_policy),
  };

  return (
    <main
      dir="rtl"
      aria-labelledby="lobby-heading"
      // #1552/#1557 (Taha 2026-12-21 «صفحة اللوبي خربانة» /
      // «الرسايل بتظهر ورا الكلام ده كله»): critical dimensions
      // are INLINE styles (a page left open across a deploy keeps
      // the old CSS chunk while client navigation loads new JS).
      // Height is EXACTLY the shell scrollport (100svh - header -
      // bottom nav), not min-height: with min-height the column
      // grew with the messages, the sticky composer rode up over
      // them, and a void sat under it. The -7rem bottom margin
      // cancels app-scroll's pb-28. Inside (#1570), the header/
      // meetup/seats zone is fixed, secondary cards are capped,
      // and the chat (flex-1) takes every remaining pixel, so
      // the composer is always docked right above the bottom
      // nav and never covers a message or moves.
      style={{
        height:
          'calc(100svh - 3.5rem - 4rem - env(safe-area-inset-top) - env(safe-area-inset-bottom))',
        marginBottom: '-7rem',
        overflow: 'hidden',
        overscrollBehavior: 'none',
      }}
      className="flex flex-col bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]"
    >
      <div className="mx-auto flex min-h-0 w-full max-w-[560px] flex-1 flex-col">
        {/* Fixed header zone (#1570): lobby header, meetup and
            seats NEVER scroll or move — shrink-0 in flow, and
            touch-action none so a drag starting here cannot
            scroll anything (taps still work; the meetup picker
            re-enables pan-y on its own capped list below). The
            old single above-chat scroller (42% cap) still moved
            meetup/seats under the sticky bar on driver lobbies. */}
        <div className="shrink-0" style={{ touchAction: 'none' }}>
        {isPreview ? (
          <p
            role="note"
            className="mx-3 mt-2 rounded-2xl border border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)] bg-[var(--fs-orange-soft)] px-4 py-2.5 text-center text-[13px] font-bold leading-6 text-[var(--fs-brand-text)]"
          >
            وضع المعاينة: دي بيانات تجريبية، والرسايل والتغييرات هنا مش
            هتتبعت ولا هتتحفظ.
          </p>
        ) : null}
        {/* Lobby redesign (#1537, Taha-approved Gemini design): a
            pinned compact top bar — back, destination + status,
            share, SOS shield, overflow menu (lock booking / leave,
            separated so leave is never a mis-tap) — then the
            meetup/seats strip, then the full-height chat. No stacked
            cards, no explainer copy. */}
        <section
          aria-label="معلومات الرحلة"
          className="relative z-30 border-b border-[var(--fs-border-subtle)] bg-[var(--fs-surface)]"
        >
          <div className="flex items-center gap-2 px-3 py-2">
            <Link
              href="/home?browse=1"
              aria-label="رجوع للبحث"
              className="tap flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[var(--fs-text)] transition active:scale-[0.97]"
            >
              <ArrowRight className="h-[18px] w-[18px]" aria-hidden="true" />
            </Link>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-center gap-2">
                <h1 id="lobby-heading" className="text-[17px] font-bold leading-[1.3]">
                  {destination}
                </h1>
                <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--fs-orange-soft)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--fs-brand-text)]">
                  {statusLabel}
                  {status !== 'cancelled' &&
                  status !== 'completed' &&
                  !tripExpired &&
                  emptySlots === 0
                    ? ' • اكتمل'
                    : ''}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[12px] font-semibold text-[var(--fs-text-muted)]">
                {asText(tripRow.trip_mode) === 'driver_carpool'
                  ? 'رحلة سائق'
                  : 'جروب طلبة'}
                {departureTimeLabel ? (
                  <>
                    {' • التحرك '}
                    <time dateTime={new Date(departureStartMs).toISOString()}>{departureTimeLabel}</time>
                  </>
                ) : (
                  ''
                )}
              </p>
            </div>
            {/* No share icon in the header (#1552): the seats-strip
                «دعوة» pill and the empty-chat CTA already share, and
                the fourth header button was truncating the
                destination + departure time on Taha's phone. The
                approved design header is back + title + SOS + menu. */}
            {showSafety ? (
              <TripSafetyActions
                key={asText(tripRow.id) || routeId}
                tripId={asText(tripRow.id) || routeId}
                status={status}
                isPreview={isPreview}
                canShare={asText(tripRow.trip_mode) === 'driver_carpool'}
                trigger="header"
                renderShareCard={false}
              />
            ) : null}
            <div className="relative shrink-0">
              <button
                type="button"
                aria-label="خيارات الجروب"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((value) => !value)}
                className="tap flex h-10 w-10 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[var(--fs-text-muted)] transition active:scale-[0.97]"
              >
                <MoreVertical className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
              {menuOpen ? (
                <>
                  <button
                    type="button"
                    aria-hidden="true"
                    tabIndex={-1}
                    onClick={() => setMenuOpen(false)}
                    className="fixed inset-0 z-30 cursor-default"
                  />
                  <div className="absolute left-0 top-12 z-40 w-56 space-y-1 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface)] p-1.5 shadow-[var(--fs-shadow-elevated)]">
                    {lifecycleStep && status === 'matching' ? (
                      <button
                        type="button"
                        disabled={lifecyclePending}
                        onClick={() => void advanceTripLifecycle()}
                        className="tap flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-right text-[13.5px] font-semibold text-[var(--fs-text)] transition hover:bg-[var(--fs-surface-2)] active:scale-[0.98] disabled:opacity-60"
                      >
                        <Lock className="h-4 w-4 shrink-0 text-[var(--fs-brand-text)]" aria-hidden="true" />
                        <span>
                          {lifecyclePending
                            ? 'بنحدّث حالة الرحلة…'
                            : lifecycleArmedFor === status
                              ? lifecycleStep.confirmLabel
                              : lifecycleStep.label}
                        </span>
                      </button>
                    ) : null}
                    {showLeave ? (
                      <>
                        {lifecycleStep && status === 'matching' ? (
                          <div className="my-1 border-t border-[var(--fs-border-subtle)]" />
                        ) : null}
                        <button
                          type="button"
                          disabled={leavePending}
                          onClick={onLeaveTap}
                          className={`tap flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-right text-[13.5px] font-bold text-[var(--fs-danger)] transition hover:bg-[var(--fs-danger-bg)] active:scale-[0.98] disabled:opacity-60 ${
                            leaveArmed ? 'bg-[var(--fs-danger-bg)]' : ''
                          }`}
                        >
                          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            {leavePending
                              ? 'بنخرجك…'
                              : leaveArmed
                                ? isCreator &&
                                  asText(tripRow.trip_mode) === 'driver_carpool'
                                  ? 'متأكد؟ الرحلة هتتلغي كلها'
                                  : isCreator && activeParticipants.length <= 1
                                    ? 'متأكد؟ الجروب هيتلغي'
                                    : isCreator
                                      ? 'متأكد؟ الأدمن هيتنقل لغيرك'
                                      : 'متأكد؟ مكانك هيفضى'
                                : 'مغادرة الجروب'}
                          </span>
                        </button>
                      </>
                    ) : null}
                    {!showLeave && !(lifecycleStep && status === 'matching') ? (
                      <p className="px-3 py-2 text-[12.5px] font-semibold text-[var(--fs-text-muted)]">
                        مفيش خيارات متاحة دلوقتي.
                      </p>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>
          </div>
          {lifecycleError && status === 'matching' ? (
            <p role="alert" className="px-4 pb-2 text-center text-[12.5px] font-semibold text-[var(--fs-danger)]">
              {lifecycleError}
            </p>
          ) : null}
          {leaveError ? (
            <p role="alert" className="px-4 pb-2 text-center text-[12.5px] font-semibold text-[var(--fs-danger)]">
              {leaveError}
            </p>
          ) : null}
          <div className="px-4 pb-1">
            {/* Meetup point box (Gemini #1451): point + inline «غيّر»
                for the creator; picker opens right under the box. */}
            <div className="flex items-center justify-between gap-2 border-t border-[var(--fs-border-subtle)] py-1">
              <span className="flex min-w-0 items-center gap-1.5 py-1 text-[12.5px] font-semibold text-[var(--fs-text)]">
                <MapPin className="h-4 w-4 shrink-0 text-[var(--fs-brand-text)]" aria-hidden="true" />
                <span className="truncate">
                  {meetup?.name
                    ? `التجمع: ${arabicDigits(meetup.name)}`
                    : asText(tripRow.meetup_point_id)
                      ? 'نقطة التجمع مش ظاهرة دلوقتي'
                      : status === 'cancelled' || status === 'completed' || tripExpired
                        ? 'نقطة التجمع مش متحددة'
                        : 'نقطة التجمع هتظهر هنا لما تتحدد'}
                </span>
              </span>
              {showMeetupChange ? (
                <button
                  type="button"
                  onClick={() =>
                    meetupPickerOpen
                      ? setMeetupPickerOpen(false)
                      : void openMeetupPicker()
                  }
                  aria-expanded={meetupPickerOpen}
                  className="tap inline-flex min-h-[36px] shrink-0 items-center px-1 text-[12.5px] font-bold text-[var(--fs-brand-text)] transition active:scale-[0.98]"
                >
                  {meetup?.name ? 'غيّر' : 'حدّدها'}
                </button>
              ) : null}
            </div>
            {showMeetupChange && meetupPickerOpen ? (
              <div
                className="mt-2 space-y-2"
                style={{
                  maxHeight: '40svh',
                  overflowY: 'auto',
                  overscrollBehavior: 'none',
                  touchAction: 'pan-y',
                }}
              >
                {meetupOptions.length === 0 ? (
                  <p className="text-center text-[13px] font-semibold leading-6 text-[var(--fs-text-muted)]">
                    مفيش نقاط تجمع متاحة للجامعة دي دلوقتي.
                  </p>
                ) : null}
                {meetupOptions.map((point) => (
                  <button
                    key={point.id}
                    type="button"
                    disabled={meetupSaving}
                    aria-pressed={meetup?.id === point.id}
                    onClick={() => void saveMeetupPoint(point.id)}
                    className="tap block min-h-[52px] w-full rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-3 py-2.5 text-[14px] font-bold text-[var(--fs-text)] transition active:scale-[0.985] disabled:opacity-60"
                  >
                    {arabicDigits(point.name)}
                    {point.landmark_hint ? (
                      <span className="block text-[12px] font-semibold text-[var(--fs-text-muted)]">
                        {point.landmark_hint}
                      </span>
                    ) : null}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setMeetupPickerOpen(false)}
                  className="tap mx-auto flex min-h-[44px] items-center px-3 py-1 text-[12px] font-bold text-[var(--fs-text-muted)] underline underline-offset-4"
                >
                  إلغاء
                </button>
              </div>
            ) : null}
          </div>

          {/* Circles = members + seats_available (driver capacity may
              make the group < 4, driver slot may make it 5): one nowrap
              row, each circle sized to the real total — no wrap, no
              phantom missing slot. */}
          <div className="flex flex-nowrap items-start gap-2 border-t border-[var(--fs-border-subtle)] px-4 py-2">
            {memberSlots.map((slot, index) => (
              <button
                key={slot.key}
                type="button"
                disabled={
                  slot.extra ||
                  slot.userId === '' ||
                  slot.userId === currentUserId ||
                  currentUserId === ''
                }
                aria-label={
                  slot.extra || slot.userId === currentUserId
                    ? undefined
                    : `خيارات ${slot.name.split(' ')[0]}`
                }
                onClick={() => setMemberSheetId(slot.userId)}
                className="tap flex w-11 shrink-0 flex-col items-center gap-0.5 transition active:scale-95 disabled:cursor-default disabled:active:scale-100"
              >
                <div className="relative shrink-0">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-[12px] font-bold ${
                      slot.isHost && !slot.extra
                        ? 'bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] ring-2 ring-[color-mix(in_srgb,var(--fs-brand)_35%,transparent)] ring-offset-2 ring-offset-[var(--fs-surface-1)]'
                        : avatarColors[index % avatarColors.length]
                    }`}
                    aria-hidden="true"
                  >
                    {slot.extra ? (
                      '+'
                    ) : avatarUrls[slot.userId] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={avatarUrls[slot.userId]} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    ) : (
                      nameInitial(slot.name, '؟')
                    )}
                  </div>
                </div>
                <span className="w-full min-w-0 text-center">
                <span className="block truncate text-[11px] font-semibold leading-4 text-[var(--fs-text)]">
                  {slot.extra ? 'معاه حد' : slot.name.split(' ')[0]}
                </span>
                <span
                  className={`block truncate text-[10.5px] font-semibold leading-4 ${
                    slot.isHost && !slot.extra
                      ? 'text-[var(--fs-brand-text)]'
                      : 'text-[var(--fs-text-subtle)]'
                  }`}
                >
                  {slot.isHost && !slot.extra
                    ? asText(tripRow.trip_mode) === 'driver_carpool'
                      ? 'السائق'
                      : 'أدمن'
                    : slot.status === 'no_show'
                      ? 'ما حضرش'
                      : 'راكب'}
                </span>
                </span>
              </button>
            ))}
            {Array.from({
              length:
                status === 'cancelled' || status === 'completed' || tripExpired
                  ? 0
                  : emptySlots,
            }).map((_, index) => (
              <div key={`empty-${index}`} className="flex w-11 shrink-0 flex-col items-center gap-0.5">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--fs-border-strong)] text-[var(--fs-brand-text)]"
                  aria-hidden="true"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </div>
                <span className="text-[11px] font-semibold text-[var(--fs-text-subtle)]">
                  {status === 'matching' && !windowEnded ? 'متاح' : 'مش متاح'}
                </span>
              </div>
            ))}
            <span className="flex-1" />
            {!isPreview && emptySlots > 0 && status === 'matching' && !windowEnded ? (
              <ShareTripButton {...shareInput} variant="pill" label="دعوة" />
            ) : (
              <span className="shrink-0 pt-2 text-[11.5px] font-bold tabular-nums text-[var(--fs-success-text)]">
                {memberSlots.length} جاهزين
              </span>
            )}
          </div>
          {vehicleHeader ? (
            <div
              aria-label="بيانات عربية السائق"
              className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-3.5 py-2.5"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Car className="h-5 w-5 shrink-0 text-[var(--fs-brand-text)]" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-bold leading-5">{vehicleHeader.label}</span>
                  {driverProfile?.vehicle_verified === true ? (
                    <span className="flex items-center gap-1 text-[11.5px] font-bold text-[var(--fs-accent-text)]">
                      <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      العربية موثّقة
                    </span>
                  ) : null}
                </span>
              </span>
              {vehicleHeader.plate ? (
                <span
                  dir="ltr"
                  className="shrink-0 rounded-lg border border-[var(--fs-border-strong)] bg-[var(--fs-surface-2)] px-2.5 py-1 font-mono text-[14px] font-black tracking-wide tabular-nums"
                >
                  {vehicleHeader.plate}
                </span>
              ) : null}
            </div>
          ) : null}
          {driverProfile ? (
            <div className="px-4 pb-3">
              <DriverTrustCard
                name={asText(driverProfile.full_name) || 'سائق FareShare'}
                faculty={asText(driverProfile.faculty) || null}
                avatarUrl={avatarUrls[creatorId] ?? null}
                ratingAvg={
                  typeof driverProfile.rating_avg === 'number' ||
                  typeof driverProfile.rating_avg === 'string'
                    ? driverProfile.rating_avg
                    : null
                }
                ratingCount={
                  typeof driverProfile.rating_count === 'number'
                    ? driverProfile.rating_count
                    : null
                }
                completedTrips={
                  typeof driverProfile.completed_driver_trips === 'number'
                    ? driverProfile.completed_driver_trips
                    : null
                }
                studentVerified={driverProfile.student_verified === true}
                driverVerified={driverProfile.driver_verified === true}
                vehicleVerified={driverProfile.vehicle_verified === true}
              />
            </div>
          ) : null}
          {/* Member actions sheet (#1552): Gemini flash-lite spec
              (Hydrogen daily cap) — bottom sheet, drag handle,
              56px avatar + name + role badge, outlined block
              button, filled remove with two-tap confirm, ghost
              cancel. Portaled to body with inline zIndex so it
              paints above the bottom nav even on a page left open
              across a deploy (old CSS chunk). Permissions and
              handlers are exactly the old text row's. */}
          {typeof document !== 'undefined'
            ? createPortal(
                <AnimatePresence>
                  {memberSheetSlot ? (
                    <div
                      ref={memberSheetRef}
                      data-dialog-root
                      style={{ zIndex: 80 }}
                      className="fixed inset-0"
                      role="dialog"
                      aria-modal="true"
                      aria-label={`خيارات ${memberSheetSlot.name.split(' ')[0]}`}
                    >
                      <motion.button
                        type="button"
                        tabIndex={-1}
                        aria-label="اقفل"
                        className="absolute inset-0 h-full w-full cursor-default bg-[var(--fs-scrim)]"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={
                          reduceMotion ? { duration: 0 } : { duration: 0.18 }
                        }
                        onClick={() => setMemberSheetId(null)}
                      />
                      <motion.div
                        initial={{ y: '100%' }}
                        animate={{ y: 0 }}
                        exit={{ y: '100%' }}
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: 'spring', stiffness: 360, damping: 34 }
                        }
                        className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[430px] rounded-t-3xl border-t border-[var(--fs-border)] bg-[var(--fs-surface)] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[var(--fs-shadow-elevated)]"
                      >
                        <div
                          aria-hidden="true"
                          className="mx-auto mb-4 h-1 w-9 rounded-full bg-[var(--fs-border-strong)]"
                        />
                        <div className="flex items-center gap-3.5">
                          <div
                            aria-hidden="true"
                            className={`flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full text-[20px] font-bold ${
                              memberSheetSlot.isHost
                                ? 'bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] ring-2 ring-[color-mix(in_srgb,var(--fs-brand)_35%,transparent)]'
                                : 'bg-[var(--fs-surface-2)] text-[var(--fs-text)]'
                            }`}
                          >
                            {avatarUrls[memberSheetSlot.userId] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={avatarUrls[memberSheetSlot.userId]}
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              nameInitial(memberSheetSlot.name, '؟')
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-[18px] font-bold leading-tight">
                              {memberSheetSlot.name}
                            </p>
                            <span className="mt-1 inline-flex items-center rounded-full bg-[var(--fs-orange-soft)] px-2 py-0.5 text-[12px] font-bold text-[var(--fs-brand-text)]">
                              {memberSheetSlot.isHost
                                ? asText(tripRow.trip_mode) ===
                                  'driver_carpool'
                                  ? 'السائق'
                                  : 'أدمن'
                                : memberSheetSlot.status === 'no_show'
                                  ? 'ما حضرش'
                                  : 'راكب'}
                            </span>
                          </div>
                        </div>
                        <div className="mt-5 space-y-2.5">
                          <button
                            type="button"
                            disabled={
                              blockPendingId === memberSheetSlot.userId
                            }
                            aria-pressed={blockedIds.has(
                              memberSheetSlot.userId,
                            )}
                            onClick={() =>
                              void toggleBlock(memberSheetSlot.userId)
                            }
                            className="tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--fs-danger)_40%,transparent)] px-4 text-[14px] font-bold text-[var(--fs-danger)] transition active:scale-[0.985] disabled:opacity-50"
                          >
                            {blockedIds.has(memberSheetSlot.userId) ? (
                              <UserCheck className="h-5 w-5" aria-hidden="true" />
                            ) : (
                              <UserX className="h-5 w-5" aria-hidden="true" />
                            )}
                            {blockPendingId === memberSheetSlot.userId
                              ? 'لحظة…'
                              : blockedIds.has(memberSheetSlot.userId)
                                ? `إلغاء حظر ${memberSheetSlot.name.split(' ')[0]}`
                                : `حظر ${memberSheetSlot.name.split(' ')[0]}`}
                          </button>
                          {isCreator &&
                          !isPreview &&
                          !memberSheetSlot.isHost &&
                          (status === 'matching' ||
                            status === 'locked' ||
                            status === 'boarding') &&
                          (memberSheetSlot.status === 'confirmed' ||
                            memberSheetSlot.status === 'arrived_meetup') ? (
                            <button
                              type="button"
                              disabled={
                                removePendingId === memberSheetSlot.userId
                              }
                              onClick={() =>
                                void removeParticipant(
                                  memberSheetSlot.userId,
                                )
                              }
                              className={`tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[14px] font-black text-[var(--fs-on-danger)] transition active:scale-[0.985] disabled:opacity-50 ${
                                removeArmedId === memberSheetSlot.userId
                                  ? 'bg-[var(--fs-danger)]'
                                  : 'bg-[color-mix(in_srgb,var(--fs-danger)_82%,black)]'
                              }`}
                            >
                              <Trash2 className="h-5 w-5" aria-hidden="true" />
                              {removePendingId === memberSheetSlot.userId
                                ? 'بنشيل…'
                                : removeArmedId === memberSheetSlot.userId
                                  ? `متأكد؟ شيل ${memberSheetSlot.name.split(' ')[0]}`
                                  : `شيل ${memberSheetSlot.name.split(' ')[0]} من الجروب`}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setMemberSheetId(null)}
                            className="tap flex min-h-[48px] w-full items-center justify-center rounded-2xl px-4 text-[14px] font-bold text-[var(--fs-text-muted)] transition active:scale-[0.985]"
                          >
                            إلغاء
                          </button>
                        </div>
                      </motion.div>
                    </div>
                  ) : null}
                </AnimatePresence>,
                document.body,
              )
            : null}
          {blockError && (
            <p role="alert" className="px-4 pb-3 text-center text-[12px] font-semibold text-[var(--fs-danger)]">
              {blockError}
            </p>
          )}
          {removeError && (
            <p role="alert" className="px-4 pb-3 text-center text-[12px] font-semibold text-[var(--fs-danger)]">
              {removeError}
            </p>
          )}

          {/* Outside the meetup picker gate: PR #75's status
              message must stay visible after fetchLobby closes the picker. */}
          {meetupMsg ? (
            <p
              role="alert"
              className={`px-4 pb-3 text-center text-[12px] font-semibold ${meetupMsg.startsWith('نقطة التجمع اتحدّثت') ? 'text-[var(--fs-success-text)]' : 'text-[var(--fs-danger)]'}`}
            >
              {meetupMsg}
            </p>
          ) : null}
        </section>
        </div>

        {/* Secondary action cards (gateway/lifecycle/waitlist/
            tracking/join — #1570): the ONLY other zone, capped
            and overscroll-contained so a tall driver/tracking
            card can never squeeze the chat or chain-scroll the
            page, while its buttons stay reachable. Everything
            Taha named fixed — app header, lobby header, meetup,
            seats, quick replies, composer, bottom nav — sits
            outside this zone and never moves. */}
        <div
          className="min-h-0 shrink overflow-y-auto"
          style={{
            overscrollBehavior: 'none',
            maxHeight: '28%',
            touchAction: 'pan-y',
          }}
        >
        <div className="space-y-2 px-3 pt-2">
        {/* Gemini nav spec: action gateway card — meetup/summary were
            orphaned pages. Hidden while matching/locked (no premature
            check-ins); prominent at boarding/completed, compact while
            in progress. The 2s lobby poll pops it in live when the
            creator advances the status. */}
        {/* #1452: student groups end at gathering — one calm line,
            no code/meetup/start steps. */}
        {asText(tripRow.trip_mode) !== 'driver_carpool' &&
        (status === 'locked' ||
          status === 'boarding' ||
          status === 'in_progress') &&
        (isPreview || isCreator || ownActiveParticipant !== null) ? (
          <section
            aria-label="اتجمعتوا"
            className="fs-card rounded-[20px] border border-[var(--fs-border-subtle)] p-4 text-center"
          >
            <p className="text-[15px] font-bold leading-6">
              اتجمعتوا خلاص ✓ اطلبوا عربيتكم سوا
              {meetup?.name ? ` من ${meetup.name}` : ''}، واتفقوا في الشات.
            </p>
          </section>
        ) : null}
        {asText(tripRow.trip_mode) === 'driver_carpool' &&
        (status === 'boarding' ||
          status === 'in_progress' ||
          status === 'completed') &&
        (isPreview || isCreator || ownActiveParticipant !== null) ? (
          <section
            aria-label={status === 'completed' ? 'حساب المشوار' : 'التجمع والركوب'}
            className={`fs-card rounded-[20px] border border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)] ${
              status === 'in_progress' ? 'p-3.5' : 'p-4'
            }`}
          >
            <p className="text-[15px] font-bold leading-6">
              {status === 'boarding'
                ? isCreator
                  ? 'التجمع بدأ — ادي كود الركوب للطلبة بعد ما يركبوا فعلًا'
                  : meetup?.name
                    ? 'التجمع بدأ عند نقطة التجمع'
                    : 'التجمع بدأ — نقطة التجمع مش ظاهرة هنا، تابع شات الجروب'
                : status === 'in_progress'
                  ? isCreator
                    ? allRidersBoarded
                      ? 'كل الركاب أكّدوا ركوبهم بالكود ✓'
                      : 'لسه حد ما أكّدش الكود؟'
                    : ownBoarded
                      ? 'ركوبك متأكّد ✓ — مستنيين الوصول'
                      : 'لسه ما أكّدتش ركوبك بالكود!'
                  : isCreator ||
                    ownBoarded ||
                    asText(asRecord(ownParticipant ?? {}).status) === 'completed'
                    ? 'الحمد لله على السلامة! المشوار خلص'
                    : 'المشوار خلص — إنت ما اتسجلتش راكب فيه'}
            </p>
            <Link
              href={`/trips/${encodeURIComponent(asText(tripRow.id) || routeId)}/${
                status === 'completed' ? 'summary' : 'meetup'
              }`}
              className={`tap mt-3 flex w-full items-center justify-center rounded-2xl px-4 font-bold transition active:scale-[0.985] ${
                status === 'in_progress' && !isCreator && ownBoarded
                  ? 'min-h-[44px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] text-[14px] text-[var(--fs-brand-text)]'
                  : 'h-[52px] bg-[image:var(--fs-brand-grad)] text-[15px] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]'
              }`}
            >
              {status === 'boarding'
                ? isCreator
                  ? 'افتح شاشة التجمع والكود'
                  : 'وصلت للنقطة؟ سجّل وصولك وبعدين ركوبك'
                : status === 'in_progress'
                  ? isCreator
                    ? 'شاشة الكود والتجمع'
                    : ownBoarded
                      ? 'صفحة التجمع'
                      : 'أكّد ركوبك دلوقتي'
                  : 'افتح حساب المشوار والتقييم'}
            </Link>
          </section>
        ) : null}

        {lifecycleStep && status !== 'matching' ? (
          <div>
            {lifecycleError ? (
              <p
                role="alert"
                className="mb-3 rounded-xl bg-[var(--fs-danger-bg)] px-3 py-2 text-center text-[14px] font-semibold text-[var(--fs-danger)]"
              >
                {lifecycleError}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => void advanceTripLifecycle()}
              disabled={lifecyclePending}
              className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-60"
            >
              {lifecyclePending
                ? 'بنحدّث حالة الرحلة…'
                : lifecycleArmedFor === status
                  ? lifecycleStep.confirmLabel
                  : lifecycleStep.label}
            </button>
            <p className="mt-1.5 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">
              {lifecycleStep.hint}
            </p>
          </div>
        ) : null}

        {/* Issue #957: waitlist state — waiting, or an offer with a
            live 90-second countdown and one-tap acceptance. */}
        {waitlistRow && !isPreview ? (
          <section
            aria-label="قائمة الانتظار"
            className="fs-card rounded-[20px] p-4 text-center"
          >
            <p className="text-[15px] font-bold">
              {waitlistStateLabel(waitlistRow.status)}
            </p>
            {waitlistRow.status === 'offered' ? (
              <>
                <p
                  className="mt-1 text-[28px] font-black tabular-nums text-[var(--fs-brand-text)]"
                  aria-live="polite"
                >
                  {offerSecondsLeft(waitlistRow.offer_expires_at, nowMs)} ثانية
                </p>
                <button
                  type="button"
                  disabled={waitlistPending}
                  onClick={() => void acceptWaitlistOffer()}
                  className="tap mt-2 flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] transition active:scale-[0.985] disabled:opacity-60"
                >
                  {waitlistPending ? 'بنحجز مكانك…' : 'اقبل واحجز المكان'}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={waitlistPending}
                onClick={() => void cancelWaitlist()}
                className="tap mt-3 inline-flex min-h-[44px] items-center px-3 text-[13px] font-bold text-[var(--fs-danger)] underline-offset-2 hover:underline disabled:opacity-50"
              >
                إلغاء الانتظار
              </button>
            )}
            {waitlistError ? (
              <p role="alert" className="mt-2 text-[13px] font-semibold text-[var(--fs-danger)]">
                {waitlistError}
              </p>
            ) : null}
          </section>
        ) : null}


        {/* Live tracking (Taha 2026-12-15, Uber-style): DRIVER trips only
            («التراكينج ده بس لو هو راكب مع سواق») — student ride-splits
            never render it. Members only; RLS gates the position rows. */}
        {asText(tripRow.trip_mode) === 'driver_carpool' &&
        (isPreview ||
          isCreator ||
          // Mirror the trip_live_positions SELECT RLS (confirmed/
          // arrived_meetup/boarded only, like canChat above):
          // isActiveParticipantRow also passes requested/completed/
          // no_show rows, who got the card but could never read a
          // position and saw «لسه السواق مبدأش مشاركة الموقع»
          // forever, even while the driver was sharing.
          (ownParticipant !== null &&
            ['confirmed', 'arrived_meetup', 'boarded'].includes(
              asText(asRecord(ownParticipant).status),
            ))) &&
        (isPreview ||
          (!tripExpired && status !== 'cancelled' && status !== 'completed')) ? (
          <TripLiveTracking
            tripId={asText(tripRow.id) || routeId}
            currentUserId={currentUserId}
            creatorId={creatorId}
            creatorName={
              memberSlots.find((slot) => slot.isHost && !slot.extra)?.name ?? ''
            }
            vehicleId={asText(tripRow.vehicle_id) || null}
            destinationLabel={destination}
            destinationPoint={tripRow.destination_point ?? null}
            meetupLabel={meetup?.name}
            meetupPoint={meetupCoordinates}
            isPreview={isPreview}
          />
        ) : null}

        {/* Driver family-share card (#951): SOS itself lives in the
            header shield (#1537); this instance renders only the
            temporary share-link card, driver trips only. */}
        {showSafety && asText(tripRow.trip_mode) === 'driver_carpool' ? (
          <TripSafetyActions
            key={asText(tripRow.id) || routeId}
            tripId={asText(tripRow.id) || routeId}
            status={status}
            isPreview={isPreview}
            canShare={asText(tripRow.trip_mode) === 'driver_carpool'}
            renderSos={false}
          />
        ) : null}

        {/* Tracking end state (#950): the moment the trip ends, the
            server deletes the driver's live position and the SELECT
            policy stops serving it, so the map above unmounts on the
            next 2s poll. Replace it with a clean end state instead
            of a silently vanished card — passengers see the trip is
            over, and the driver gets explicit confirmation that
            their location is no longer being shared. Completed
            participant rows are included: settlement flips riders
            to 'completed', and they are exactly who was watching. */}
        {asText(tripRow.trip_mode) === 'driver_carpool' &&
        !isPreview &&
        (tripExpired || status === 'cancelled' || status === 'completed') &&
        (isCreator ||
          (ownParticipant !== null &&
            ['confirmed', 'arrived_meetup', 'boarded', 'completed'].includes(
              asText(asRecord(ownParticipant).status),
            ))) ? (
          <section
            aria-label="تتبع الرحلة المباشر"
            className="fs-card shrink-0 rounded-[20px] px-4 py-3 text-center"
          >
            <p className="text-[14px] font-bold leading-6">
              {status === 'cancelled'
                ? 'الرحلة اتلغت'
                : status === 'completed'
                  ? 'الرحلة خلصت'
                  : 'وقت التحرك عدى'}
            </p>
            <p className="mt-0.5 text-[13px] font-semibold leading-6 text-[var(--fs-text-muted)]">
              {isCreator
                ? 'مشاركة الموقع المباشر مقفولة — موقعك مش بيتمشارك دلوقتي.'
                : 'موقع السواق مش ظاهر دلوقتي.'}
            </p>
          </section>
        ) : null}

        {error && (
          <div className="flex items-start justify-between gap-3 rounded-[20px] border border-[var(--fs-danger-border)] bg-[var(--fs-danger-bg)] px-4 py-3 text-[14px] font-semibold leading-6 text-[var(--fs-danger)]">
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

        {showGuestJoinPrompt ? (
          <div>
            <Link
              href={`/auth?mode=signin&redirect=${encodeURIComponent(
                `/trips/${routeId}/lobby`,
              )}`}
              className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              سجّل دخول كطالب موثّق وانضم للرحلة
            </Link>
            <p className="mt-1.5 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">
              الانضمام والشات لطلبة الجامعة الموثّقين بس، وهنرجّعك للرحلة
              دي بعد تسجيل الدخول.
            </p>
          </div>
        ) : null}

        {canJoin ? (
          <div>
            {joinError ? (
              <p className="mb-3 rounded-xl bg-[var(--fs-danger-bg)] px-3 py-2 text-center text-[14px] font-semibold text-[var(--fs-danger)]">
                {joinError}
              </p>
            ) : null}
            {switchFromTripId ? (
              <div className="mb-3 flex gap-2">
                <button
                  type="button"
                  disabled={joining}
                  onClick={() => void handleJoinTrip(switchFromTripId)}
                  className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] transition active:scale-[0.985] disabled:opacity-60"
                >
                  {joining ? 'بنبدّل…' : 'بدّل للمشوار ده'}
                </button>
                <Link
                  href={`/trips/${switchFromTripId}/lobby`}
                  className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl border border-[var(--fs-border)] px-4 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
                >
                  ارجع لمشواري الحالي
                </Link>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void handleJoinTrip()}
              disabled={joining}
              className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-60"
            >
              {joining
                ? 'بنضمّك…'
                : asText(tripRow.trip_mode) === 'driver_carpool' &&
                    asNumber(tripRow.price_per_seat_egp, 0) > 0
                  ? `انضم بمقعد واحد (${formatNumber(asNumber(tripRow.price_per_seat_egp, 0))} ج كاش عند الوصول)`
                  : 'انضم بمقعد واحد'}
            </button>
            {asText(tripRow.trip_mode) === 'driver_carpool' ? (
              asNumber(tripRow.price_per_seat_egp, 0) > 0 ? null : (
                <p className="mt-1.5 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">
                  سعر الكرسي مش ظاهر هنا — ما تنضمش غير لو متفق على السعر مع السائق.
                </p>
              )
            ) : (
              <p className="mt-1.5 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">
                جروب طلبة: حصتك من تكلفة المشوار بتتفقوا عليها مع المنظم، وبتدفعها كاش عند الوصول.
              </p>
            )}
          </div>
        ) : null}

        </div>
        </div>

        {/* Full-height group chat (#1537): messages scroll inside,
            quick replies + composer docked at the bottom. #1557
            (Taha 2026-12-21 «الرسايل بتظهر ورا الكلام ده كله»):
            the composer is NOT sticky and the section is pure
            flex-1 inside the exact-height main. The old
            minHeight:320 + a sticky composer made the
            column taller than Taha's phone viewport, so sticky
            pulled the composer UP over the messages (bubbles
            hidden behind the quick replies) and left its natural
            space as a void above the bottom nav. Now the
            header zone is fixed (#1570) and this section takes
            exactly the remaining height with NO min-height floor
            (the old 220px floor could push the composer past
            the bottom of main under tall driver blocks, where
            overflow hidden clipped it), messages scroll inside
            it — the one scrolling list — and the composer sits
            in flow right under them, docked above the nav, no
            overlap, no void, never moving. */}
        <section aria-label="شات الجروب" style={{ minHeight: 0 }} className="flex min-h-0 flex-1 flex-col border-t border-[var(--fs-border-subtle)] bg-[var(--fs-surface)]">
          <div id="lobby-chat-messages" ref={chatScrollRef} style={{ overscrollBehavior: 'none', touchAction: 'pan-y' }} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3" aria-live="polite">
            {visibleMessages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 py-10 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
                  <Sparkles className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-[15px] font-bold">الجروب جاهز ليكم</p>
                <p className="mt-1 max-w-[300px] text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
                  أول ما زمايلك ينضموا هتتفقوا هنا على التحرك ونقطة النزول في {destination}.
                </p>
                {!isPreview && emptySlots > 0 && status === 'matching' && !windowEnded ? (
                  <ShareTripButton
                    {...shareInput}
                    variant="cta"
                    label="ابعت لينك الجروب لزمايلك"
                    className="mt-4"
                  />
                ) : null}
              </div>
            ) : (
              displayedMessages.map((message, index) => {
                const row = asRecord(message);
                const messageType = asText(row.message_type) || 'text';
                const body = asText(row.body);
                const messageId =
                  asText(row.id) || `${asText(row.created_at)}-${index.toString()}`;

                if (messageType === 'system') {
                  return (
                    <div key={messageId} className="flex justify-center">
                      <p className="max-w-[90%] rounded-full bg-[var(--fs-surface-2)] px-3 py-1 text-center text-[12px] font-medium leading-5 text-[var(--fs-text-muted)]">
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
                  (senderId === creatorId ? 'صاحب الرحلة' : 'طالب معانا');
                const isMine = senderId !== '' && senderId === currentUserId;
                const isQuickStatus = messageType === 'quick_status';
                const optimisticStatus =
                  row.status === 'pending' || row.status === 'failed'
                    ? row.status
                    : null;
                const optimisticError =
                  optimisticStatus === 'failed'
                    ? asText(row.errorText)
                    : '';

                return (
                  <div
                    key={messageId}
                    className="flex items-start gap-2.5"
                  >
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] text-[11px] font-bold text-[var(--fs-text)]">
                      {nameInitial(senderName, '؟')}
                    </div>
                    <div className="flex min-w-0 max-w-[82%] flex-col items-start text-right">
                      <div className="mb-0.5 flex w-full flex-wrap items-baseline justify-start gap-x-2 text-right">
                        <span className="text-[12px] font-bold">{senderName.split(' ')[0]}</span>
                        <time
                          dir="ltr"
                          dateTime={validDate(row.created_at)?.toISOString()}
                          className="text-[12px] text-[var(--fs-text-subtle)] tabular-nums"
                        >
                          {formatTime(row.created_at)}
                        </time>
                      </div>
                      <div
                        className={`w-fit max-w-full self-start rounded-2xl px-3.5 py-1.5 text-right text-[14px] leading-[1.45] ${
                          optimisticStatus === 'pending' ? 'opacity-70' : ''
                        } ${
                          isMine
                            ? 'rounded-te-sm bg-[var(--fs-brand)] font-medium text-[var(--fs-on-brand)]'
                            : isQuickStatus
                              ? 'rounded-ts-sm border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] font-semibold text-[var(--fs-success-text)]'
                              : 'rounded-ts-sm border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] text-[var(--fs-text)]'
                        }`}
                      >
                        {body}
                      </div>
                      {optimisticStatus === 'pending' && (
                        <p
                          role="status"
                          className="mt-0.5 text-[11px] font-medium text-[var(--fs-text-muted)]"
                        >
                          بيتبعت…
                        </p>
                      )}
                      {optimisticStatus === 'failed' && (
                        <div className="mt-0.5">
                          <p
                            role="alert"
                            className="text-[11px] font-semibold leading-4 text-[var(--fs-danger)]"
                          >
                            ماتبعتتش{optimisticError ? ` — ${optimisticError}` : ''}
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              void sendMessage(
                                body,
                                messageType === 'quick_status'
                                  ? 'quick_status'
                                  : 'text',
                                message as OptimisticMessage,
                              )
                            }
                            className="tap mt-1 min-h-[44px] rounded-full border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-3.5 text-[12px] font-bold text-[var(--fs-text)] shadow-[var(--fs-shadow-card)] transition active:scale-95"
                          >
                            حاول تاني
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* The join invitation must only show when joining is actually
              possible: the join button renders only on canJoin, and
              reserve_trip_seat rejects locked/boarding trips and full trips
              server-side — inviting a join there is a dead end. */}
          {!canChat && !loading && (
            <p className="px-4 pb-3 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]">
              {!chatTripOpen
                ? chatClosedLabel
                : currentUserId === ''
                  ? status === 'matching' && availableSeats > 0 && !windowEnded
                    ? 'سجّل دخول كطالب موثّق وانضم للرحلة عشان تتكلم في الشات.'
                    : 'الشات للي اتأكد انضمامهم أو وصلوا نقطة التجمع أو ركبوا بس.'
                  : canJoin
                    ? 'الشات للي اتأكد انضمامهم أو وصلوا أو ركبوا بس — انضم للرحلة عشان تتكلم معاهم.'
                    : ownParticipant !== null
                      ? 'الشات بيفتح للي اتأكد انضمامهم أو وصلوا أو ركبوا بس — حالتك الحالية مش بتسمح تبعت رسايل.'
                      : 'الشات للي اتأكد انضمامهم أو وصلوا نقطة التجمع أو ركبوا بس.'}
            </p>
          )}

          {chatError && (
            <p role="alert" className="mx-3 mb-2 rounded-xl border border-[var(--fs-danger-border)] bg-[var(--fs-surface-1)] px-3 py-2 text-center text-[12px] font-semibold leading-5 text-[var(--fs-danger)] shadow-[var(--fs-shadow-card)]">
              {chatError}
            </p>
          )}

          {canChat ? (
            <div className="shrink-0 border-t border-[var(--fs-border-subtle)] bg-[var(--fs-surface)] px-3.5 pb-2 pt-2">
              <div role="group" style={{ scrollbarWidth: 'none', overscrollBehavior: 'none', touchAction: 'pan-x' }} className="mb-1.5 flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5" aria-label="ردود سريعة — بتتبعت على طول لما تدوس عليها">
                {['أنا عند نقطة التجمع', 'في الطريق', '٥ دقايق وأوصل', 'مستنيكوا'].map(
                  (quickReply) => (
                    <button
                      key={quickReply}
                      type="button"
                      aria-label={`ابعت «${quickReply}» للجروب على طول`}
                      onClick={() =>
                        void sendMessage(quickReply, 'quick_status')
                      }
                      className="tap min-h-[36px] shrink-0 whitespace-nowrap rounded-full border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-3 py-1.5 text-[11.5px] font-bold text-[var(--fs-text)] shadow-[var(--fs-shadow-card)] transition active:scale-95 disabled:opacity-50"
                    >
                      {quickReply}
                    </button>
                  ),
                )}
              </div>
              <form
                style={{ touchAction: 'none' }}
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendMessage(draft, 'text');
                }}
              >
                <input
                  value={draft}
                  onChange={(event) =>
                    // Cap by code points (DB char_length(body) <= 500),
                    // not maxLength's UTF-16 units, which truncated
                    // emoji-heavy messages at half the allowed length.
                    // Leave IME composition alone; the composition-end
                    // change caps it.
                    setDraft(
                      (event.nativeEvent as InputEvent).isComposing
                        ? event.target.value
                        : capCodePoints(event.target.value, 500),
                    )
                  }
                  enterKeyHint="send"
                  placeholder="اكتب رسالة للجروب…"
                  aria-label="رسالتك للجروب"
                  className="h-11 min-w-0 flex-1 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 text-[14px] text-[var(--fs-text)] outline-none placeholder:text-[var(--fs-text-subtle)] focus:border-[var(--fs-brand)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--fs-brand)_25%,transparent)] disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={draft.trim() === ''}
                  aria-label="إرسال"
                  className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-95 disabled:opacity-50"
                >
                  <Send className="h-[18px] w-[18px] -scale-x-100" aria-hidden="true" />
                </button>
              </form>
            </div>
          ) : null}
        {/* Creator leave only (Taha, 2026-12-10: «شيل فكرة الغاء الرحلة») —
            leaving transfers admin to the earliest member. */}
        {creatorLeaveEligible ? (
          <div>
            {leaveError && (
              <p role="alert" className="mt-3 rounded-xl bg-[var(--fs-danger-bg)] px-3 py-2 text-center text-[14px] font-semibold text-[var(--fs-danger)]">
                {leaveError}
              </p>
            )}
          </div>
        ) : null}

        {canLeave && (
          <div>
            {leaveError && (
              <p role="alert" className="mt-3 rounded-xl bg-[var(--fs-danger-bg)] px-3 py-2 text-center text-[14px] font-semibold text-[var(--fs-danger)]">
                {leaveError}
              </p>
            )}
          </div>
        )}
        </section>
      </div>
    </main>
  );
}

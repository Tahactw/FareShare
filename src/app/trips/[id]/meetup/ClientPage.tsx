"use client";

import { MapPin, MapPinOff } from "lucide-react";


import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  getDb,
  getLiveSessionUserId,
  isBackendConfigured,
  TRIP_PUBLIC_COLUMNS,
} from "@/lib/backend";
import {
  meetupCoordinatesForName,
  walkingDistanceLabel,
  type MeetupCoordinates,
} from "@/lib/meetup-points";
import { resolveTripId } from "@/lib/trip-id";
import { tripLifecycleStep } from "@/lib/trip-lifecycle";
import { haptic } from "@/lib/haptics";
import { isOffline, offlineActionMessage } from "@/lib/offline";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import TripSafetyActions from "@/components/TripSafetyActions";
import DriverTrustCard from "@/components/DriverTrustCard";
import { AVATAR_URL_REFRESH_MS, getAvatarUrl } from "@/lib/upload";
import { usePolling } from "@/lib/usePolling";

type MeetupTrip = {
  id: string;
  creator_id: string;
  trip_mode: string | null;
  meetup_point_id: string | null;
  destination_label: string | null;
  boarding_pin: string | null;
  status: string;
  departure_window_end: string | null;
};

// Nothing auto-expires a trip: an old matching/locked trip keeps its
// status forever past departure_window_end, while lobby join and live
// tracking already treat it as dead. Mirror that here (and in the
// server gate, migration 20261217015200) so arrival/boarding cannot
// mint 'boarded' proof days later. boarding/in_progress legitimately
// run past the window. A missing/unparseable window never blocks
// client-side (the server still guards); the 10s poll keeps this
// render-time check fresh.
function meetupTripExpired(
  status: string | null | undefined,
  departureWindowEnd: string | null | undefined,
): boolean {
  if (status !== "matching" && status !== "locked") return false;
  const windowEndMs = Date.parse(departureWindowEnd ?? "");
  return Number.isFinite(windowEndMs) && windowEndMs < Date.now();
}

type Participant = {
  id: string;
  trip_id: string;
  user_id: string;
  role: string | null;
  status: string;
  arrived_at: string | null;
  boarded_at: string | null;
};

// Driver trust card (#952) row from get_trip_members: the same
// member-gated RPC the lobby/home cards read. vehicle_label is
// make/model/color for the driver row of a driver_carpool trip only;
// the RPC never returns plate, phone, email, or documents.
type MeetupDriver = {
  user_id: string;
  full_name: string;
  faculty?: string | null;
  role: string;
  avatar_key?: string | null;
  rating_avg?: number | string | null;
  rating_count?: number | null;
  completed_driver_trips?: number | null;
  student_verified?: boolean | null;
  driver_verified?: boolean | null;
  vehicle_verified?: boolean | null;
  vehicle_label?: string | null;
};

type MeetupPoint = {
  id: string;
  name: string;
  landmark_hint: string | null;
};

const PREVIEW_RIDER_ID = "preview-rider";
const PREVIEW_DRIVER_ID = "preview-driver";

// Campus trip times are Cairo times; pin the zone so a device set to
// another timezone never shows a shifted meetup/departure time.
const dateTimeFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Cairo",
});

// Meetup errors used to surface the raw PostgREST/Supabase message
// ("Failed to fetch", "JWT expired", "permission denied ...") straight
// into the Arabic UI. Preserve messages that are already Arabic (the
// 0-row guards throw Arabic) and map technical English ones to Arabic.
function getErrorMessage(error: unknown): string {
  const fallbackMessage = "حصلت مشكلة غير متوقعة. جرّب تاني.";

  if (!(error instanceof Error) || !error.message) {
    return fallbackMessage;
  }

  const message = error.message;

  if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(message)) {
    return message;
  }

  const normalizedMessage = message.toLowerCase();

  if (
    normalizedMessage.includes("fetch") ||
    normalizedMessage.includes("network") ||
    normalizedMessage.includes("failed to fetch") ||
    normalizedMessage.includes("network error") ||
    normalizedMessage.includes("load failed") ||
    normalizedMessage.includes("timeout") ||
    normalizedMessage.includes("econnrefused")
  ) {
    return "مش قادرين نوصل للخادم دلوقتي. اتأكد من النت وجرّب تاني.";
  }

  if (
    normalizedMessage.includes("jwt") ||
    normalizedMessage.includes("expired") ||
    normalizedMessage.includes("session") ||
    normalizedMessage.includes("unauthorized") ||
    normalizedMessage.includes("invalid token") ||
    normalizedMessage.includes("401")
  ) {
    return "جلستك انتهت. سجّل دخول تاني وجرّب.";
  }

  if (
    normalizedMessage.includes("permission denied") ||
    normalizedMessage.includes("not allowed") ||
    normalizedMessage.includes("forbidden") ||
    normalizedMessage.includes("403") ||
    normalizedMessage.includes("rls") ||
    normalizedMessage.includes("row-level") ||
    normalizedMessage.includes("policy")
  ) {
    return "معندكش صلاحية للعملية دي دلوقتي.";
  }

  if (
    normalizedMessage.includes("not found") ||
    normalizedMessage.includes("404") ||
    normalizedMessage.includes("no rows") ||
    normalizedMessage.includes("pgrst116") ||
    // Malformed link id (e.g. /trips/abc/meetup): .eq('id', ...) on the UUID
    // PK returns 400 code 22P02 «invalid input syntax for type uuid» — same
    // not-found outcome as PGRST116 (PR #125 fixed the lobby the same way).
    normalizedMessage.includes("invalid input syntax for type uuid")
  ) {
    return "مش لاقيين البيانات دي. ممكن تكون اتغيرت أو اللينك مش صح.";
  }

  return fallbackMessage;
}

function formatDateTime(value: string | null): string {
  if (!value) return "";

  try {
    return dateTimeFormatter.format(new Date(value));
  } catch {
    return "";
  }
}

function normalizePin(value: string): string {
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  const easternDigits = "۰۱۲۳۴۵۶۷۸۹";

  return value
    .replace(/[٠-٩]/g, (digit) => String(arabicDigits.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(easternDigits.indexOf(digit)))
    .replace(/\D/g, "")
    .slice(0, 4);
}

function isActiveParticipant(participant: Participant): boolean {
  return !["cancelled", "canceled", "declined", "left"].includes(
    participant.status,
  );
}

function tripStatusLabel(status: string): string {
  switch (status) {
    case "in_progress":
      return "الرحلة بدأت";
    case "completed":
      return "الرحلة خلصت";
    case "cancelled":
      return "الرحلة اتلغت";
    case "boarding":
      return "بنركب دلوقتي";
    case "matching":
    case "locked":
    case "confirmed":
      return "لسه بنتجمع";
    default:
      return "بنجهز الرحلة";
  }
}

// The student's position is used ONLY on this device (approximate
// walking distance to the meetup point, issue #822). It is never sent
// to the backend or shared with anyone — this is not live tracking,
// which stays driver-trips-only.
function requestLocation(): Promise<MeetupCoordinates | null> {
  if (!("geolocation" in navigator)) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        }),
      () => resolve(null),
      {
        enableHighAccuracy: false,
        timeout: 7000,
        maximumAge: 120000,
      },
    );
  });
}

// Keyed by trip id: client-side navigation from trip A's meetup
// page to trip B's reuses this component instance, so without the
// key the PIN entry, armed lifecycle confirm, own position and A's
// trip/roster would carry into B while the handlers target B. The
// key forces a full remount per trip (lobby pattern).
export default function MeetupPage() {
  const params = useParams<{ id: string }>();
  const tripId = resolveTripId(params.id);
  return <MeetupPageInner key={tripId} />;
}

function MeetupPageInner() {
  const params = useParams<{ id: string }>();
  const tripId = resolveTripId(params.id);
  const [db] = useState(() => getDb());
  // Preview seed is only for a genuinely unconfigured backend. A
  // configured backend whose client failed to initialise also makes
  // getDb() null, but seeding there would show a fake meetup point,
  // roster and boarding PIN (2468) as if they were this trip's.
  const isPreview = db === null && !isBackendConfigured();

  const [trip, setTrip] = useState<MeetupTrip | null>(null);
  const [meetupPoint, setMeetupPoint] = useState<MeetupPoint | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [driverCard, setDriverCard] = useState<MeetupDriver | null>(null);
  const [driverAvatarUrl, setDriverAvatarUrl] = useState<string | null>(null);
  // Avatar key the current driverAvatarUrl belongs to, so the 10s
  // silent poll does not blank/refetch the photo every tick. The
  // signed URL expires after 300s (upload.ts), so the poll re-signs
  // once it is AVATAR_URL_REFRESH_MS old (30s retry floor on failure,
  // current URL kept) — a long meetup wait used to break the photo
  // with no recovery until reload (lobby/profile already re-sign).
  const driverAvatarKeyRef = useRef<string | null>(null);
  const driverAvatarFetchedAtRef = useRef(0);
  const driverAvatarAttemptAtRef = useRef(0);
  const [actorId, setActorId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [pin, setPin] = useState("");
  const [creatorPin, setCreatorPin] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  // Gemini nav spec: creator lifecycle mirror on meetup (ابدأ الرحلة /
  // انهي الرحلة) so the physical flow finishes without bouncing to lobby.
  // Armed state is keyed to the status it was armed under (lobby
  // pattern): a bare boolean survived the boarding auto-start / silent
  // poll flipping boarding -> in_progress, so the button rendered
  // already-armed «متأكد؟ انهي الرحلة» and one tap completed the trip
  // at the meetup point — the two-tap confirm for the terminal action
  // was never given. Auto-disarm after 6s like the lobby.
  const [lifecycleArmedFor, setLifecycleArmedFor] = useState<string | null>(
    null,
  );
  const lifecycleArmTimerRef = useRef<number | null>(null);
  const lifecycleArmed =
    lifecycleArmedFor !== null && lifecycleArmedFor === trip?.status;
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  // On-device position for the approximate distance-to-meetup label
  // (#822). Null until permission is granted; never leaves the device.
  const [ownPosition, setOwnPosition] = useState<MeetupCoordinates | null>(
    null,
  );
  const [locationDenied, setLocationDenied] = useState(false);
  const [watchOwnPosition, setWatchOwnPosition] = useState(false);
  // Identity epoch (profile/subcard pattern): bumped on cross-tab
  // invalidation; arrival/boarding handlers capture it and abort
  // before writes / drop post-await state if the account changed.
  const identityEpochRef = useRef(0);
  // Synchronous cross-action lock (lobby/profile/summary pattern): busy
  // is React state, so it only disables the buttons after a re-render —
  // a fast double-tap/Enter re-enters arrival/boarding in the same tick
  // (a wrong-PIN double submit burns 2 of the 5 lockout attempts, and
  // arrival + boarding race the shared busy/error/message slots). One
  // shared symbol token serializes both handlers; identity invalidation
  // drops it, and the token check stops a pre-invalidation handler from
  // releasing the new account's lock.
  const actionLockRef = useRef<symbol | null>(null);
  const releaseActionLock = (token: symbol) => {
    if (actionLockRef.current === token) actionLockRef.current = null;
  };
  // Load sequence guard: a silent refresh started before an
  // arrival/boarding action (or an identity change) must not commit
  // its pre-action roster over the handler's own commit.
  const loadSeqRef = useRef(0);
  // Silent refresh must not start during a foreground load: it bumps
  // the load sequence, which would discard that load and strand the
  // loading skeleton (silent loads never clear it).
  const loadingRef = useRef(true);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // Cross-tab sign-out / account switch: the creator PIN and the
  // participant list are identity-scoped — clear them (and the actor)
  // immediately, then reload under the live identity. reloadKey also
  // re-runs the actor-id effect below.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    actionLockRef.current = null;
    if (lifecycleArmTimerRef.current !== null) {
      window.clearTimeout(lifecycleArmTimerRef.current);
      lifecycleArmTimerRef.current = null;
    }
    setLifecycleArmedFor(null);
    setBusy(false);
    setTrip(null);
    setMeetupPoint(null);
    setParticipants([]);
    setDriverCard(null);
    setDriverAvatarUrl(null);
    driverAvatarKeyRef.current = null;
    setActorId(null);
    setCreatorPin(null);
    setOwnPosition(null);
    setLocationDenied(false);
    setWatchOwnPosition(false);
    setPin("");
    setActionError(null);
    setActionMessage(null);
    setLoadError(null);
    setLoading(true);
    setReloadKey((key) => key + 1);
  });

  useEffect(() => {
    if (isPreview) {
      setActorId(PREVIEW_RIDER_ID);
      return;
    }
    // Session-strict actor id (PR #31 pattern): an expired session must never
    // resurrect a stale stored id — actorId stays null so the «مش قادرين نحدد
    // حسابك» banner shows. A signed-in user with cleared localStorage still
    // resolves via the live session.
    let cancelled = false;
    void (async () => {
      const sessionId = await getLiveSessionUserId();
      if (!cancelled) setActorId(sessionId);
    })();
    return () => {
      cancelled = true;
    };
  }, [isPreview, reloadKey]);

  // Keyed on stable trip fields, not the trip object: silent refresh
  // commits a fresh trip object every poll, which must not re-run
  // the creator-PIN RPC every 10 seconds.
  const pinTripId = trip?.id ?? null;
  const pinCreatorId = trip?.creator_id ?? null;
  useEffect(() => {
    // Creator-only PIN (server RPC): the captain reads it to riders.
    // boarding_pin is not a readable column anymore.
    if (!db || !pinTripId || !actorId || pinCreatorId !== actorId) {
      // Not (or no longer) the creator: a previously fetched PIN must
      // never linger for a different actor.
      setCreatorPin(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data, error } = await db.rpc("get_trip_boarding_pin", {
        p_trip_id: pinTripId,
      });
      if (!cancelled && !error && typeof data === "string") {
        setCreatorPin(data.trim());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [db, pinTripId, pinCreatorId, actorId]);

  const loadMeetup = useCallback(
    async (silent = false): Promise<boolean> => {
      const seq = ++loadSeqRef.current;
      const epoch = identityEpochRef.current;
      const stale = () => seq !== loadSeqRef.current;
      // Silent (background) refresh: never flash the loading skeleton,
      // clear action banners, or commit over an in-flight
      // arrival/boarding — and never replace good data with an error
      // state on a transient poll failure (the next tick retries).
      const silentBlocked = () =>
        silent &&
        (epoch !== identityEpochRef.current ||
          actionLockRef.current !== null);
      if (!silent) {
        setLoading(true);
        setLoadError(null);
        setActionError(null);
        setActionMessage(null);
      }

      // Silent refresh never touches preview mock state.
      if (silent && !db) return false;

      if (!db) {
        if (isBackendConfigured()) {
          // Configured-but-failed backend: show the load error, never
          // the preview meetup. Silent refresh already returned above.
          if (!silent) {
            setLoadError(
              "مش قادرين نحمّل تفاصيل نقطة المقابلة دلوقتي. جرّب تاني.",
            );
            setLoading(false);
          }
          return false;
        }
        const now = new Date().toISOString();

        setTrip({
          id: tripId,
          creator_id: PREVIEW_DRIVER_ID,
          trip_mode: "driver_carpool",
          meetup_point_id: "preview-meetup-point",
          destination_label: "ميدان التحرير",
          boarding_pin: "2468",
          status: "confirmed",
          departure_window_end: null,
        });
        setMeetupPoint({
          id: "preview-meetup-point",
          name: "بوابة 1",
          landmark_hint:
            "جنب كشك الأمن، عند المظلة الكبيرة. اقف في مكان آمن ومتعترضش دخول العربيات.",
        });
        setDriverCard(null);
        setDriverAvatarUrl(null);
        driverAvatarKeyRef.current = null;
        setParticipants([
          {
            id: "preview-participant-current",
            trip_id: tripId,
            user_id: PREVIEW_RIDER_ID,
            role: "rider",
            status: "confirmed",
            arrived_at: null,
            boarded_at: null,
          },
          {
            id: "preview-participant-other",
            trip_id: tripId,
            user_id: "preview-other-rider",
            role: "rider",
            status: "boarded",
            arrived_at: now,
            boarded_at: now,
          },
        ]);
        setLoading(false);
        return true;
      }

      const client = db;

      try {
        const tripResponse = await client
          .from("trips")
          .select(TRIP_PUBLIC_COLUMNS)
          .eq("id", tripId)
          .maybeSingle();

        if (tripResponse.error) {
          throw new Error(tripResponse.error.message);
        }

        const loadedTrip = tripResponse.data as MeetupTrip | null;
        if (!loadedTrip) {
          throw new Error("مش لاقيين الرحلة دي. ممكن تكون اتلغت أو اللينك مش صح.");
        }

        const participantsResponse = await client
          .from("trip_participants")
          .select("*")
          .eq("trip_id", tripId);

        if (participantsResponse.error) {
          throw new Error(participantsResponse.error.message);
        }

        let loadedPoint: MeetupPoint | null = null;
        let pointReadFailed = false;

        if (loadedTrip.meetup_point_id) {
          const pointResponse = await client
            .from("campus_meetup_points")
            .select("*")
            .eq("id", loadedTrip.meetup_point_id)
            .maybeSingle();

          // Fail-soft: the point name/hint are display-only (the JSX
          // already falls back to "نقطة المقابلة" + a generic hint), so a
          // transient point-read failure must not kill the whole page and
          // block arrival/boarding. Only the trip + participants reads
          // above are load-blocking.
          if (!pointResponse.error) {
            loadedPoint = pointResponse.data as MeetupPoint | null;
          } else {
            pointReadFailed = true;
          }
        }

        // Driver trust card (#952): who the rider is boarding with,
        // at the physical meetup moment. Fail-soft like the point
        // read — a members-read failure hides the card, it must
        // never block arrival/boarding. Driver trips only; a
        // student ride-split has no driver card.
        let loadedDriver: MeetupDriver | null = null;
        let driverReadFailed = false;
        if (loadedTrip.trip_mode === "driver_carpool") {
          const membersResponse = await client.rpc("get_trip_members", {
            p_trip_id: tripId,
          });
          if (!membersResponse.error && Array.isArray(membersResponse.data)) {
            loadedDriver =
              (membersResponse.data as MeetupDriver[]).find(
                (member) => member.role === "driver",
              ) ?? null;
          } else {
            driverReadFailed = true;
          }
        }

        if (stale() || silentBlocked()) return true;

        setTrip(loadedTrip);
        setParticipants((participantsResponse.data ?? []) as Participant[]);
        // A silent refresh must not blank a known driver card on a
        // transient members-read failure (meetup-point pattern).
        if (!silent || !driverReadFailed) {
          setDriverCard(loadedDriver);
          const avatarKey = loadedDriver?.avatar_key ?? null;
          const avatarNow = Date.now();
          const avatarKeyChanged = avatarKey !== driverAvatarKeyRef.current;
          const avatarStale =
            avatarKey !== null &&
            avatarNow - driverAvatarFetchedAtRef.current >=
              AVATAR_URL_REFRESH_MS &&
            avatarNow - driverAvatarAttemptAtRef.current >= 30_000;
          if (avatarKeyChanged || avatarStale) {
            driverAvatarKeyRef.current = avatarKey;
            driverAvatarAttemptAtRef.current = avatarNow;
            if (avatarKeyChanged) {
              driverAvatarFetchedAtRef.current = 0;
              setDriverAvatarUrl(null);
            }
            if (avatarKey) {
              void getAvatarUrl(avatarKey).then((url) => {
                if (
                  url &&
                  !stale() &&
                  epoch === identityEpochRef.current &&
                  driverAvatarKeyRef.current === avatarKey
                ) {
                  driverAvatarFetchedAtRef.current = Date.now();
                  setDriverAvatarUrl(url);
                }
              });
            }
          }
        }
        // A silent refresh must not blank a known meetup point on a
        // transient point-read failure.
        if (!silent || !pointReadFailed) {
          setMeetupPoint(loadedPoint);
        }
        if (silent) {
          // Full silent recovery: clear only a stale load error.
          setLoadError(null);
        }
        return !pointReadFailed;
      } catch (error) {
        if (!stale() && !silent) {
          setLoadError(getErrorMessage(error));
        }
        return stale();
      } finally {
        if (!stale() && !silent) setLoading(false);
      }
    },
    [db, tripId],
  );

  useEffect(() => {
    void loadMeetup();
  }, [loadMeetup, reloadKey]);

  // Other participants arrive/board from their own devices and the
  // trip can be cancelled/completed/started elsewhere: without a
  // refresh the roster and status freeze at mount-time state at the
  // exact physical meetup moment. Mirror vehicles (#271): visible-tab
  // poll while the trip is still live, plus silent refresh on
  // focus/visibility return in any state. Keyed on primitives so a
  // poll commit (fresh trip object) does not reset the interval.
  const tripLoaded = trip !== null;
  const tripClosedForPoll =
    trip?.status === "cancelled" || trip?.status === "completed";
  // Shared poller (#939): 10s poll while the trip is live, focus/
  // visibility/online refresh in any state, failure backoff with
  // jitter, zero requests offline/hidden; skipped while loading or
  // an action owns the page.
  usePolling(() => loadMeetup(true), {
    intervalMs: tripLoaded && !tripClosedForPoll ? 10_000 : null,
    enabled: !isPreview,
    refreshOnFocus: true,
    canRun: () => !loadingRef.current && actionLockRef.current === null,
  });

  const ownParticipant =
    participants.find((participant) => participant.user_id === actorId) ?? null;

  // Copy audit: the creator is the captain — rider copy ("wait for the
  // captain", "the PIN the captain will give you") must not address him.
  const isCreator = Boolean(actorId && trip && trip.creator_id === actorId);

  // Meetup coordinates (#822): keyed by the existing point name in
  // src/lib/meetup-points.ts. Unknown/legacy points get null and keep
  // today's name-only card — no broken link, no invented distance.
  const meetupCoordinates = meetupCoordinatesForName(meetupPoint?.name);
  const meetupLat = meetupCoordinates?.lat;
  const meetupLng = meetupCoordinates?.lng;
  const distanceLabel = walkingDistanceLabel(ownPosition, meetupCoordinates);

  // Location: never prompt on load. If permission was already granted
  // we may watch on-device; if denied we quietly show no distance
  // (no error wall); if undecided the student opts in with the button.
  useEffect(() => {
    if (!("permissions" in navigator) || !navigator.permissions?.query) {
      return;
    }
    let cancelled = false;
    let permissionStatus: PermissionStatus | null = null;
    const applyState = () => {
      if (cancelled || !permissionStatus) return;
      if (permissionStatus.state === "granted") {
        setLocationDenied(false);
        setWatchOwnPosition(true);
      } else if (permissionStatus.state === "denied") {
        setLocationDenied(true);
        setWatchOwnPosition(false);
        setOwnPosition(null);
      }
    };
    navigator.permissions
      .query({ name: "geolocation" })
      .then((status) => {
        permissionStatus = status;
        applyState();
        status.addEventListener("change", applyState);
      })
      .catch(() => {
        // Permissions API unavailable (older Safari): the opt-in
        // button still works via getCurrentPosition.
      });
    return () => {
      cancelled = true;
      permissionStatus?.removeEventListener("change", applyState);
    };
  }, []);

  // On-device watch while the meetup card is shown, so the approximate
  // distance updates as the student walks. The position stays in this
  // tab's state only — nothing is sent or shared.
  useEffect(() => {
    if (
      !watchOwnPosition ||
      meetupLat === undefined ||
      meetupLng === undefined ||
      !("geolocation" in navigator)
    ) {
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        setOwnPosition({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          setLocationDenied(true);
          setWatchOwnPosition(false);
          setOwnPosition(null);
        }
        // Transient timeouts keep the last label; no error wall.
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [watchOwnPosition, meetupLat, meetupLng]);

  async function handleShowDistance() {
    const epoch = identityEpochRef.current;
    const position = await requestLocation();
    // Cross-tab account switch during the permission prompt: the
    // invalidation reset already cleared position state for the new
    // account; do not graft this account's opt-in onto it.
    if (epoch !== identityEpochRef.current) return;
    if (position) {
      setOwnPosition(position);
      setLocationDenied(false);
      setWatchOwnPosition(true);
    } else {
      // Denied/unavailable: quietly drop the distance affordance.
      setLocationDenied(true);
    }
  }

  // Round 20: arrival/boarding used to stay enabled on a cancelled or
  // completed trip, and for a rider who had already left it — the RLS
  // own-row update would happily "resurrect" them. Block both cases.
  const tripClosed = trip
    ? ['cancelled', 'completed'].includes(trip.status)
    : false;
  const tripExpired = trip
    ? meetupTripExpired(trip.status, trip.departure_window_end)
    : false;
  const leftTrip = Boolean(
    ownParticipant &&
      ['cancelled', 'canceled', 'declined', 'left', 'completed', 'no_show'].includes(
        ownParticipant.status,
      ),
  );
  const meetupBlocked = tripClosed || tripExpired || leftTrip;

  const hasArrived = Boolean(
    ownParticipant &&
      (ownParticipant.arrived_at ||
        ownParticipant.status === "arrived_meetup" ||
        ownParticipant.status === "boarded"),
  );

  const hasBoarded = Boolean(
    ownParticipant &&
      (ownParticipant.boarded_at || ownParticipant.status === "boarded"),
  );

  // meetupBlocked is mount-time state only (no reload/focus re-check) and
  // trip_participants_update_own RLS checks user_id only, so a trip
  // cancelled/completed — or leaving from another tab — after mount would
  // still let arrival/boarding writes succeed with a lying success message.
  // Re-read both rows live before writing; sync state so the existing
  // blocked banner shows. Fail-open on read error (transient network).
  // Already-advanced states count as blocked too: a stale tab tapping
  // arrival after boarding in another tab/device passed this check, and
  // the arrival update (no status predicate; the DB guard pins status
  // but not arrived_at) overwrote arrived_at to after boarded_at, then
  // locally downgraded the rider to arrived_meetup with a false success
  // — and a PIN re-entry then lied «سجل وصولك الأول» via not_arrived.
  async function checkMeetupStillOpen(
    currentTrip: MeetupTrip,
    participant: Participant,
    stale: () => boolean = () => false,
    action: "arrival" | "boarding" = "boarding",
  ): Promise<boolean> {
    if (!db) return true;

    let tripResult, participantResult;
    try {
      [tripResult, participantResult] = await Promise.all([
      db.from("trips").select("status, departure_window_end").eq("id", currentTrip.id).maybeSingle(),
      db
        .from("trip_participants")
        .select("status, arrived_at, boarded_at")
        .eq("id", participant.id)
        .maybeSingle(),
      ]);
    } catch {
      return true; // fail-open, same as a resolved read error below
    }

    if (
      tripResult.error ||
      participantResult.error ||
      !tripResult.data ||
      !participantResult.data
    ) {
      return true;
    }

    const liveTripStatus = (tripResult.data as { status?: string }).status;
    const liveWindowEnd = (
      tripResult.data as { departure_window_end?: string | null }
    ).departure_window_end;
    const liveParticipant = participantResult.data as {
      status?: string;
      arrived_at?: string | null;
      boarded_at?: string | null;
    };
    const liveParticipantStatus = liveParticipant.status;

    if (liveTripStatus === "cancelled" || liveTripStatus === "completed") {
      if (!stale()) setTrip((current) =>
        current ? { ...current, status: liveTripStatus } : current,
      );
      if (!stale()) setActionMessage(null);
      if (!stale()) setActionError(
        liveTripStatus === "cancelled"
          ? "الرحلة دي اتلغت، فمفيش وصول أو ركوب يتسجل هنا."
          : "الرحلة دي خلصت، فمفيش وصول أو ركوب يتسجل هنا.",
      );
      return false;
    }

    if (meetupTripExpired(liveTripStatus, liveWindowEnd)) {
      if (!stale()) setTrip((current) =>
        current
          ? {
              ...current,
              status: liveTripStatus ?? current.status,
              departure_window_end:
                liveWindowEnd ?? current.departure_window_end,
            }
          : current,
      );
      if (!stale()) setActionMessage(null);
      if (!stale()) setActionError(
        "وقت الرحلة دي خلص، فمفيش وصول أو ركوب يتسجل هنا.",
      );
      return false;
    }

    if (liveParticipantStatus && ["cancelled", "canceled", "declined", "left", "completed", "no_show"].includes(liveParticipantStatus)) {
      if (!stale()) setParticipants((current) =>
        current.map((item) =>
          item.id === participant.id
            ? { ...item, status: liveParticipantStatus }
            : item,
        ),
      );
      if (!stale()) setActionMessage(null);
      if (!stale()) setActionError("إنت غادرت الرحلة دي، فمفيش وصول أو ركوب يتسجل لحسابك.");
      return false;
    }

    // Already boarded (either action) or already arrived (arrival only;
    // boarding requires arrived_meetup): sync the live row — adopting
    // its timestamps, never stamping new ones — clear banners/PIN, and
    // report the recorded state instead of writing again.
    if (
      liveParticipantStatus === "boarded" ||
      (action === "arrival" && liveParticipantStatus === "arrived_meetup")
    ) {
      if (!stale()) setParticipants((current) =>
        current.map((item) =>
          item.id === participant.id
            ? {
                ...item,
                status: liveParticipantStatus,
                arrived_at: liveParticipant.arrived_at ?? item.arrived_at,
                boarded_at: liveParticipant.boarded_at ?? item.boarded_at,
              }
            : item,
        ),
      );
      if (!stale()) setPin("");
      if (!stale()) setActionError(null);
      if (!stale()) setActionMessage(
        liveParticipantStatus === "boarded"
          ? "تمام، ركوبك متسجل أصلًا."
          : isCreator
            ? "تمام، وصولك متسجل أصلًا. استنى باقي المشاركين في مكان آمن."
            : "تمام، وصولك متسجل أصلًا. استنى الكابتن في مكان آمن.",
      );
      return false;
    }

    return true;
  }

  async function handleArrival() {
    const currentTrip = trip;
    const participant = ownParticipant;

    if (!currentTrip || !participant || busy || hasArrived || meetupBlocked) return;
    // Issue #812: arrival is part of the boarding flow — offline must
    // read as a connection problem, not a failed arrival.
    if (db && isOffline()) {
      setActionMessage(null);
      setActionError(offlineActionMessage("نسجّل وصولك"));
      return;
    }
    if (actionLockRef.current) return;
    const lockToken = Symbol();
    actionLockRef.current = lockToken;
    // Invalidate any silent snapshot started before this action so it
    // cannot commit its pre-action roster over the handler's commit.
    loadSeqRef.current += 1;

    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setBusy(true);
    if (!stale()) setActionError(null);

    if (!(await checkMeetupStillOpen(currentTrip, participant, stale, "arrival"))) {
      if (!stale()) setBusy(false);
      releaseActionLock(lockToken);
      return;
    }

    if (!stale()) setActionMessage("ثواني، بنسجل وصولك...");

    const arrivalPosition = await requestLocation();
    // Geolocation can take seconds (permission prompt); leaving from
    // another tab meanwhile must not be resurrected by this write.
    if (!(await checkMeetupStillOpen(currentTrip, participant, stale, "arrival"))) {
      if (!stale()) setBusy(false);
      releaseActionLock(lockToken);
      return;
    }
    if (stale()) {
      releaseActionLock(lockToken);
      return;
    }
    const arrivedAt = new Date().toISOString();

    try {
      if (db) {
        // Round 19: verify the row actually changed — a bare update
        // returns no error when it matches zero rows, which used to show
        // "اتسجل وصولك" while nothing was saved.
        // Status predicate closes the check->write race: only a still-
        // confirmed row may take arrived_at (the DB guard pins status
        // for other states but not arrived_at).
        const { data: updatedRows, error } = await db
          .from("trip_participants")
          .update({
            status: "arrived_meetup",
            arrived_at: arrivedAt,
          })
          .eq("id", participant.id)
          .eq("trip_id", currentTrip.id)
          .eq("status", "confirmed")
          .select("id");

        if (error) throw new Error(error.message);
        if (!updatedRows || updatedRows.length !== 1) {
          // 0 rows: another tab/device advanced the row between the
          // live check and this write. Re-check — already arrived/
          // boarded/left/closed syncs state with an honest message
          // and finishes cleanly instead of a false failure.
          if (
            !(await checkMeetupStillOpen(
              currentTrip,
              participant,
              stale,
              "arrival",
            ))
          ) {
            return;
          }
          // Arabic message: the catch composes it into the user-facing
          // "مش قادرين نسجل وصولك: ..." line.
          throw new Error("الوصول ما اتسجّلش على السيرفر");
        }
      }

      if (!stale()) setParticipants((current) =>
        current.map((item) =>
          item.id === participant.id
            ? {
                ...item,
                status: "arrived_meetup",
                arrived_at: arrivedAt,
              }
            : item,
        ),
      );

      // Coordinates-by-point-name now live in src/lib/meetup-points.ts
      // (#822). The arrival position only feeds the on-device
      // approximate distance label; it is never sent anywhere.
      if (arrivalPosition && !stale()) {
        setOwnPosition(arrivalPosition);
        setLocationDenied(false);
        setWatchOwnPosition(true);
      }
      if (!stale()) setActionMessage(
        arrivalPosition
          ? isCreator
            ? "تمام، اتسجل وصولك واتأكدنا إن الموقع متاح. استنى باقي المشاركين في مكان آمن."
            : "تمام، اتسجل وصولك واتأكدنا إن الموقع متاح. استنى الكابتن في مكان آمن."
          : "اتسجل وصولك من غير حساب مسافة. لو الموقع مش متاح، ده مش هيمنعك من إكمال الرحلة.",
      );
    } catch (error) {
      if (!stale()) setActionMessage(null);
      if (!stale()) setActionError(`مش قادرين نسجل وصولك: ${getErrorMessage(error)}`);
    } finally {
      const ownsLock = actionLockRef.current === lockToken;
      releaseActionLock(lockToken);
      if (!stale() && ownsLock) setBusy(false);
    }
  }

  async function handleBoarding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const currentTrip = trip;
    const participant = ownParticipant;

    if (!currentTrip || !participant || busy || hasBoarded || meetupBlocked) return;
    // Locked (arrival/boarding in flight): ignore silently before
    // clearing the shared error/message slots below.
    if (actionLockRef.current) return;

    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    if (!stale()) setActionError(null);
    if (!stale()) setActionMessage(null);

    if (!hasArrived) {
      if (!stale()) setActionError("سجل وصولك لنقطة المقابلة الأول، وبعدين اكتب رقم الركوب.");
      return;
    }

    if (!/^\d{4}$/.test(pin)) {
      if (!stale()) setActionError("رقم الركوب لازم يكون ٤ أرقام.");
      return;
    }

    if (
      !db &&
      (!currentTrip.boarding_pin ||
        pin !== String(currentTrip.boarding_pin).trim())
    ) {
      if (!stale()) setActionError(
          isCreator
            ? "الرقم ده مش صح. اتأكد من الرقم اللي معاك وجرّب تاني."
            : "الرقم ده مش صح. اتأكد من الكابتن وجرّب تاني.",
        );
      return;
    }

    // Issue #812: boarding while offline is a connection problem, not
    // a wrong PIN. The typed PIN stays in place for the retry.
    if (db && isOffline()) {
      if (!stale()) setActionError(offlineActionMessage("نأكد ركوبك"));
      return;
    }

    if (actionLockRef.current) return;
    const lockToken = Symbol();
    actionLockRef.current = lockToken;
    loadSeqRef.current += 1;
    setBusy(true);

    if (!(await checkMeetupStillOpen(currentTrip, participant, stale))) {
      if (!stale()) setBusy(false);
      releaseActionLock(lockToken);
      return;
    }

    if (stale()) {
      releaseActionLock(lockToken);
      return;
    }
    const boardedAt = new Date().toISOString();

    try {
      if (db) {
        // PIN verification + boarding are one server RPC: the PIN is not
        // a readable column and direct participant updates cannot set
        // status='boarded' (security audit 2026-12-11).
        // Status RPC: the boolean board_trip_with_pin collapsed the
        // 15-minute PIN lockout into FALSE, so a correct PIN during
        // lockout showed a false "wrong PIN" message. The status
        // variant distinguishes lockout / dead session / not-arrived
        // from a genuinely wrong PIN (all caller-scoped states).
        const { data: boardStatus, error } = await db.rpc(
          "board_trip_with_pin_status",
          { p_trip_id: currentTrip.id, p_pin: pin },
        );
        if (error) throw new Error(error.message);
        if (boardStatus !== "boarded") {
          if (boardStatus === "locked") {
            if (!stale()) setActionError(
              "جرّبت الرقم غلط كذا مرة، فالركوب مقفول مؤقتًا. استنى ١٥ دقيقة وجرّب تاني.",
            );
          } else if (boardStatus === "trip_closed") {
            if (!stale()) setActionError(
              "وقت الرحلة دي خلص، فمفيش وصول أو ركوب يتسجل هنا.",
            );
          } else if (boardStatus === "not_authenticated") {
            if (!stale()) setActionError(
              "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            );
          } else if (boardStatus === "not_arrived") {
            // not_arrived also fires when boarding already happened in
            // another tab/device (RPC requires arrived_meetup). Re-check
            // live first: already-boarded syncs + honest message; only a
            // genuinely not-arrived rider gets the arrival instruction.
            if (
              await checkMeetupStillOpen(currentTrip, participant, stale)
            ) {
              if (!stale()) setActionError(
                "سجل وصولك لنقطة المقابلة الأول، وبعدين اكتب رقم الركوب.",
              );
            }
          } else {
            if (!stale()) setActionError(
          isCreator
            ? "الرقم ده مش صح. اتأكد من الرقم اللي معاك وجرّب تاني."
            : "الرقم ده مش صح. اتأكد من الكابتن وجرّب تاني.",
        );
          }
          if (!stale()) setBusy(false);
          releaseActionLock(lockToken);
          return;
        }
      }

      // PIN accepted by the server (preview boarding stays silent).
      if (db && !stale()) haptic("board");

      const nextParticipants = participants.map((item) =>
        item.id === participant.id
          ? {
              ...item,
              status: "boarded",
              boarded_at: boardedAt,
            }
          : item,
      );

      // The page loads participants once at mount, so the list above can
      // be stale: other riders may have boarded from their own devices
      // since then. Deciding everyoneBoarded on stale state tells the
      // captain «لسه مستنيين باقي المشاركين.» when nobody is left — and
      // skips the auto-start, which this submit is the only place that
      // can attempt (the captain can't re-submit once boarded, riders
      // can't update the trip row, the lobby has no start button), so the
      // trip stays stuck in 'boarding'. Re-read the roster live first
      // (the own row is already 'boarded' in the DB — the update above
      // was row-count confirmed); fail-open to the local list on read
      // error, same as checkMeetupStillOpen, so a read failure never
      // turns a recorded boarding into an error message. This does NOT
      // touch the known lifecycle case (captain boards BEFORE the last
      // rider): there everyoneBoarded is correctly false and the trip
      // still waits for a start affordance — Remy's product decision.
      let rosterForDecision = nextParticipants;
      if (db) {
        try {
          const { data: liveParticipants, error: liveParticipantsError } =
            await db
              .from("trip_participants")
              .select("*")
              .eq("trip_id", currentTrip.id);
          if (!liveParticipantsError && liveParticipants) {
            rosterForDecision = liveParticipants as Participant[];
          }
        } catch {
          // Fail-open: decide on the local list, as before.
        }
      }

      if (!stale()) setParticipants(rosterForDecision);
      if (!stale()) setPin("");

      const peopleExpectedToBoard = rosterForDecision.filter(
        (item) => isActiveParticipant(item) && item.role !== "driver",
      );

      const everyoneBoarded =
        peopleExpectedToBoard.length > 0 &&
        peopleExpectedToBoard.every((item) => item.status === "boarded");

      let tripStarted = currentTrip.status === "in_progress";
      let startWarning: string | null = null;

      // Round 17: only the trip CREATOR may update the trip row (RLS
      // trips_update_creator). When the last rider to board wasn't the
      // creator, the update failed and showed a confusing warning — and the
      // captain had no button to start the trip either (fixed in the lobby
      // this round: boarding → in_progress). So attempt the auto-start only
      // when the actor is the creator; otherwise tell the rider plainly
      // that the captain starts the trip from the lobby.
      //
      // Auto-start only from "boarding": the lobby enforces sequential
      // transitions (matching -> locked -> boarding -> in_progress) and the
      // auto-start used to skip them, flipping a still-'matching'/'locked'
      // trip straight to 'in_progress'. The page loads the trip once on
      // mount, so the status is re-read live first — the creator may have
      // auto-started the trip from another tab or device since mount.
      // The update's own status predicate is the real enforcement; a 0-row
      // result still flows into the startWarning branch below. When the
      // trip is not in 'boarding' yet, no update is attempted and no
      // warning is set — the everyoneBoarded message below already tells
      // the user the captain starts the trip from the lobby.
      //
      // Re-read for every actor, not just the creator: the trip may already
      // be "in_progress" after mount, and this page never reloads the trip
      // otherwise. Sync tripStarted so the message below reports the trip as
      // started instead of promising a lobby start.
      if (everyoneBoarded && !tripStarted) {
        if (!db) {
          tripStarted = true;
        } else {
          const { data: statusRow, error: statusError } = await db
            .from("trips")
            .select("status")
            .eq("id", currentTrip.id)
            .maybeSingle();

          const liveStatus: string = statusError
            ? currentTrip.status
            : ((statusRow as { status?: string } | null)?.status ??
              currentTrip.status);

          if (liveStatus === "in_progress") {
            tripStarted = true;
          } else if (
            liveStatus === "boarding" &&
            actorId != null &&
            actorId === currentTrip.creator_id
          ) {
            // Verify the row actually changed: a bare update returns no
            // error even when RLS matches zero rows.
            if (stale()) return;
            const { data, error } = await db
              .from("trips")
              .update({ status: "in_progress" })
              .eq("id", currentTrip.id)
              .eq("status", "boarding")
              .select("id");

            if (error || (data?.length ?? 0) !== 1) {
              startWarning =
                isCreator
                  ? "ركوبك اتسجل، بس حالة الرحلة اتحدثتش على السيرفر. تقدر تبدأها من اللوبي."
                  : "ركوبك اتسجل، بس حالة الرحلة اتحدثتش على السيرفر. الكابتن يقدر يبدأها من اللوبي.";
            } else {
              tripStarted = true;
            }
          }
        }

        if (tripStarted) {
          if (!stale()) setTrip((current) =>
            current ? { ...current, status: "in_progress" } : current,
          );
        }
      }

      if (!stale()) setActionMessage(
        tripStarted
          ? "تمام، ركوبك اتأكد وكل المشاركين ركبوا. الرحلة دلوقتي بدأت"
          : everyoneBoarded
            ? isCreator
              ? "تمام، ركوبك اتأكد وكل المشاركين ركبوا. تقدر تبدأ الرحلة من اللوبي."
              : "تمام، ركوبك اتأكد وكل المشاركين ركبوا. الكابتن هيبدأ الرحلة من اللوبي."
            : "تمام، ركوبك اتأكد. لسه مستنيين باقي المشاركين.",
      );

      if (startWarning && !stale()) setActionError(startWarning);
    } catch (error) {
      if (!stale()) setActionError(`مش قادرين نأكد ركوبك: ${getErrorMessage(error)}`);
    } finally {
      const ownsLock = actionLockRef.current === lockToken;
      releaseActionLock(lockToken);
      if (!stale() && ownsLock) setBusy(false);
    }
  }

  // #1452: student groups have no meetup/code step — the lobby
  // (chat + gathering) is the whole flow.
  useEffect(() => {
    if (trip && trip.trip_mode !== "driver_carpool" && !isPreview) {
      router.replace(`/trips/${tripId}/lobby`);
    }
  }, [trip, isPreview, router, tripId]);

  async function advanceLifecycleFromMeetup() {
    if (!trip || lifecycleBusy) return;
    const step = tripLifecycleStep(trip.status, false, trip.trip_mode);
    if (!step || (trip.status !== "boarding" && trip.status !== "in_progress"))
      return;
    if (lifecycleArmedFor !== trip.status) {
      setLifecycleArmedFor(trip.status);
      if (lifecycleArmTimerRef.current !== null) {
        window.clearTimeout(lifecycleArmTimerRef.current);
      }
      const armedStatus = trip.status;
      lifecycleArmTimerRef.current = window.setTimeout(() => {
        lifecycleArmTimerRef.current = null;
        setLifecycleArmedFor((armed) =>
          armed === armedStatus ? null : armed,
        );
      }, 6000);
      return;
    }
    if (lifecycleArmTimerRef.current !== null) {
      window.clearTimeout(lifecycleArmTimerRef.current);
      lifecycleArmTimerRef.current = null;
    }
    setLifecycleArmedFor(null);
    if (isPreview || !db) {
      setTrip((current) =>
        current ? { ...current, status: step.next } : current,
      );
      if (step.next === "completed")
        router.push(trip.trip_mode === "driver_carpool" ? `/trips/${tripId}/summary` : "/home");
      return;
    }
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    const epoch = identityEpochRef.current;
    setLifecycleBusy(true);
    setActionError(null);
    try {
      const { data, error } = await db
        .from("trips")
        .update({ status: step.next })
        .eq("id", trip.id)
        .eq("status", trip.status)
        .select("id");
      if (error) throw error;
      if (epoch !== identityEpochRef.current) return;
      if ((data?.length ?? 0) !== 1) {
        setActionError("حالة الرحلة اتغيّرت من مكان تاني. حدّث الصفحة وشوف الحالة الجديدة.");
        setReloadKey((value) => value + 1);
        return;
      }
      setTrip((current) =>
        current ? { ...current, status: step.next } : current,
      );
      if (step.next === "completed") {
        router.push(
          trip.trip_mode === "driver_carpool"
            ? `/trips/${tripId}/summary`
            : "/home",
        );
      }
    } catch {
      if (epoch === identityEpochRef.current) {
        setActionError("معرفناش نحدّث حالة الرحلة دلوقتي. جرّب تاني.");
      }
    } finally {
      releaseActionLock(token);
      setLifecycleBusy(false);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-full bg-[var(--fs-bg)] px-4 py-6 text-[var(--fs-text)] sm:px-6"
    >
      <div className="mx-auto max-w-2xl">
        <div className="mb-5 flex items-center justify-between gap-3">
          <Link
            href={`/trips/${tripId}/lobby`}
            aria-label="رجوع للوبي"
            className="inline-flex min-h-11 items-center rounded-full bg-[var(--fs-surface-1)] px-4 py-2 text-sm font-bold text-[var(--fs-success-text)] shadow-sm ring-1 ring-[var(--fs-border-subtle)] transition hover:bg-[var(--fs-success-bg)]"
          >
            → رجوع للوبي
          </Link>
          <Link
            href={`/trips/${tripId}/lobby`}
            aria-label="شات الرحلة في اللوبي"
            className="inline-flex min-h-11 items-center rounded-full bg-[var(--fs-surface-1)] px-3.5 py-2 text-xs font-semibold text-[var(--fs-success-text)] shadow-sm ring-1 ring-[var(--fs-border-subtle)] transition hover:bg-[var(--fs-success-bg)]"
          >
            💬 الشات
          </Link>
        </div>

        {isPreview && (
          <div role="status" className="mb-5 rounded-2xl border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4 text-sm leading-7 text-[var(--fs-amber-text)]">
            <strong className="block font-extrabold">
              إنت في وضع المعاينة
            </strong>
            دي بيانات تجريبية للمعاينة بس، مش رحلة حقيقية. أي وصول أو ركوب
            هتسجله هنا هيفضل مؤقت على الصفحة دي ومش هيتبعت للسيرفر.
          </div>
        )}

        <header className="mb-6">
          <p className="mb-1 text-sm font-bold text-[var(--fs-success-text)]">
            خطوة التجمع والركوب
          </p>
          <h1 className="text-3xl font-black tracking-tight">
            يلا نلحق الرحلة
          </h1>
          {trip && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-[var(--fs-text-muted)]">
              <span>رايحين: {trip.destination_label ?? "الوجهة لسه مش متحددة"}</span>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${tripExpired ? "bg-[var(--fs-amber-bg)] text-[var(--fs-amber-text)]" : "bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]"}`}>
                {tripExpired ? "وقت الرحلة خلص" : tripStatusLabel(trip.status)}
              </span>
            </div>
          )}
        </header>

        {loading ? (
          // Same card stack as the route skeleton (#1391) so route
          // skeleton -> internal loading -> content holds one shape.
          <div role="status" aria-live="polite" aria-label="بنجهّز نقطة التجمع…">
            <div aria-hidden="true" className="space-y-5">
              <div className="rounded-3xl bg-[var(--fs-surface)] p-6 shadow-[var(--fs-shadow-elevated)] sm:p-7">
                <div className="fs-skeleton mb-5 h-12 w-12 !rounded-2xl" />
                <div className="fs-skeleton h-5 w-40" />
                <div className="fs-skeleton mt-1 h-8 w-2/3" />
                <div className="fs-skeleton mt-4 h-5 w-full" />
                <div className="fs-skeleton mt-1 h-5 w-3/4" />
                <div className="mt-5 flex flex-wrap gap-2">
                  <div className="fs-skeleton h-11 w-32 !rounded-xl" />
                  <div className="fs-skeleton h-11 w-44 !rounded-xl" />
                </div>
              </div>
              <div className="fs-card p-6 sm:p-7">
                <div className="flex items-center gap-3">
                  <div className="fs-skeleton h-8 w-8 shrink-0 !rounded-full" />
                  <div className="fs-skeleton h-6 w-48" />
                </div>
                <div className="fs-skeleton mt-4 h-5 w-full" />
                <div className="fs-skeleton mt-4 h-16 w-full !rounded-2xl" />
              </div>
              <div className="rounded-[20px] bg-[var(--fs-surface)] p-6 shadow-sm sm:p-7">
                <div className="flex items-center gap-3">
                  <div className="fs-skeleton h-8 w-8 shrink-0 !rounded-full" />
                  <div className="fs-skeleton h-6 w-40" />
                  <div className="fs-skeleton ms-auto h-6 w-24 !rounded-full" />
                </div>
                <div className="fs-skeleton mt-4 h-16 w-full !rounded-2xl" />
              </div>
            </div>
          </div>
        ) : loadError ? (
          <div role="alert" className="fs-card p-6">
            <MapPinOff aria-hidden="true" className="mx-auto mb-3 h-10 w-10 text-[var(--fs-border-strong)]" strokeWidth={1.5} />
            <h2 className="mb-2 text-xl font-extrabold">الصفحة مش راضية تفتح</h2>
            <p className="mb-5 leading-7 text-[var(--fs-text-muted)]">{loadError}</p>
            <button
              type="button"
              aria-label="جرّب تحميل تفاصيل نقطة المقابلة تاني"
              onClick={() => setReloadKey((value) => value + 1)}
              className="rounded-xl bg-[var(--fs-brand)] px-5 py-3 font-bold text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)]"
            >
              جرّب تاني
            </button>
          </div>
        ) : trip ? (
          <div className="space-y-5">
            <section aria-labelledby="meetup-point-heading" className="overflow-hidden rounded-3xl bg-[var(--fs-hero-dark)] text-[var(--fs-on-hero)] shadow-[var(--fs-shadow-elevated)]">
              <div className="p-6 sm:p-7">
                <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--fs-hero-dark-soft)] text-2xl text-[var(--fs-on-hero)]">
                  <MapPin className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mb-1 text-sm text-[var(--fs-on-hero-muted)]">
                  {meetupPoint
                    ? "مكان التجمع المتفق عليه"
                    : trip.meetup_point_id
                      ? "مكان التجمع"
                      : "نقطة التجمع"}
                </p>
                <h2 id="meetup-point-heading" className="text-2xl font-black">
                  {meetupPoint?.name ??
                    (trip.meetup_point_id
                      ? "مش قادرين نعرض اسم نقطة التجمع دلوقتي"
                      : "لسه مش متحددة")}
                </h2>
                <p className="mt-4 leading-8 text-[var(--fs-on-hero)]">
                  {meetupPoint?.landmark_hint ??
                    (!meetupPoint
                      ? trip.meetup_point_id
                        ? "نقطة التجمع متحددة، بس اسمها مش ظاهر دلوقتي. تابع شات الرحلة، واستنى في مكان آمن وبعيد عن حركة العربيات."
                        : isCreator
                          ? "حدّد نقطة التجمع من اللوبي عشان الكل يعرف يقابلك فين."
                          : "الكابتن لسه محدّدش نقطة التجمع — تابع الشات، واستنى في مكان آمن وبعيد عن حركة العربيات."
                      : isCreator
                        ? "استنى باقي المشاركين في مكان آمن وبعيد عن حركة العربيات."
                        : "اسأل الكابتن عن أقرب علامة واضحة، واستنى في مكان آمن وبعيد عن حركة العربيات.")}
                </p>
                {meetupCoordinates ? (
                  <div className="mt-5 space-y-3">
                    {distanceLabel ? (
                      <p
                        role="status"
                        aria-live="polite"
                        className="text-sm font-bold text-[var(--fs-on-hero)]"
                      >
                        {distanceLabel}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      {!distanceLabel && !locationDenied ? (
                        <button
                          type="button"
                          onClick={() => {
                            void handleShowDistance();
                          }}
                          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--fs-hero-dark-soft)] px-4 py-2.5 text-sm font-bold text-[var(--fs-on-hero)] transition hover:bg-[var(--fs-hero-dark-soft-hover)]"
                        >
                          شوف المسافة من مكانك
                        </button>
                      ) : null}
                    </div>
                    <p className="text-xs leading-6 text-[var(--fs-on-hero-muted)]">
                      المسافة تقريبية وبتتحسب على جهازك بس، ومكانك مش
                      بيتبعت لحد.
                    </p>
                  </div>
                ) : null}
              </div>
              <div className="bg-[var(--fs-hero-dark-strip)] px-6 py-4 text-xs leading-6 text-[var(--fs-on-hero-muted)] sm:px-7">
                {isCreator
                  ? "لو مش لاقيين بعض، كلمهم من شات الرحلة بدل ما تتحرك لمكان تاني."
                  : "لو مش لاقي الكابتن، كلمه من شات الرحلة بدل ما تتحرك لمكان تاني."}
              </div>
            </section>

            {/* Driver trust card (#952): the meetup screen is where
                the rider physically waits and boards, so the
                driver/car identity check must be here too, not only
                pre-join (matches/home) and in the lobby. Same member
                gate as the safety actions below; the driver never
                sees their own card. Plate/phone are never in the
                payload. */}
            {driverCard &&
            trip.trip_mode === "driver_carpool" &&
            actorId !== driverCard.user_id &&
            ownParticipant !== null &&
            ["confirmed", "arrived_meetup", "boarded"].includes(
              ownParticipant.status,
            ) &&
            !tripExpired &&
            !tripClosed ? (
              <section
                aria-labelledby="meetup-driver-heading"
                className="fs-card p-5 sm:p-6"
              >
                <h2
                  id="meetup-driver-heading"
                  className="mb-3 text-lg font-black"
                >
                  اتأكد من الكابتن والعربية قبل ما تركب
                </h2>
                <DriverTrustCard
                  name={driverCard.full_name || "سائق FareShare"}
                  faculty={driverCard.faculty}
                  avatarUrl={driverAvatarUrl}
                  vehicleLabel={driverCard.vehicle_label}
                  ratingAvg={driverCard.rating_avg}
                  ratingCount={driverCard.rating_count}
                  completedTrips={driverCard.completed_driver_trips}
                  studentVerified={driverCard.student_verified}
                  driverVerified={driverCard.driver_verified}
                  vehicleVerified={driverCard.vehicle_verified}
                />
              </section>
            ) : null}

            {!actorId && !isPreview && (
              <div role="alert" className="rounded-2xl border border-[var(--fs-danger)] bg-[var(--fs-c-danger-bg)] p-4 text-sm leading-7 text-[var(--fs-danger)]">
                مش قادرين نحدد حسابك على الجهاز ده. افتح الرحلة من حسابك الأول
                علشان نقدر نسجل وصولك وركوبك.
              </div>
            )}

            {actorId && !ownParticipant && (
              <div role="status" className="rounded-2xl border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4 text-sm leading-7 text-[var(--fs-amber-text)]">
                حسابك مش ظاهر ضمن المشاركين المؤكدين في الرحلة دي، فمفيش سجل
                مشاركة نقدر نحدثه.
              </div>
            )}

            {meetupBlocked && (
              <div role="status" className="rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4 text-sm leading-7 text-[var(--fs-text-muted)]">
                {tripClosed
                  ? trip?.status === 'cancelled'
                    ? 'الرحلة دي اتلغت، فمفيش وصول أو ركوب يتسجل هنا.'
                    : 'الرحلة دي خلصت، فمفيش وصول أو ركوب يتسجل هنا.'
                  : tripExpired
                    ? 'وقت الرحلة دي خلص، فمفيش وصول أو ركوب يتسجل هنا.'
                    : 'إنت غادرت الرحلة دي، فمفيش وصول أو ركوب يتسجل لحسابك.'}
              </div>
            )}

            {(actionMessage || actionError) && (
              <div
                role={actionError ? "alert" : "status"}
                aria-live={actionError ? "assertive" : "polite"}
                className={`rounded-2xl p-4 text-sm font-semibold leading-7 ${
                  actionError
                    ? "border border-[var(--fs-danger)] bg-[var(--fs-c-danger-bg)] text-[var(--fs-danger)]"
                    : "border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]"
                }`}
              >
                {actionMessage && <p>{actionMessage}</p>}
                {actionError && <p className={actionMessage ? "mt-2" : ""}>{actionError}</p>}
              </div>
            )}

            {/* In-trip safety (#951): the meetup screen is where a rider
                physically waits and boards, so SOS + the temporary
                share link must be reachable here too, not only in the
                lobby. Same member gate as the lobby (creator or
                confirmed/arrived/boarded participant, mirroring the
                server gate); the component itself hides on non-active
                trip statuses, and an expired window hides it here. */}
            {(isPreview ||
              isCreator ||
              (ownParticipant !== null &&
                ["confirmed", "arrived_meetup", "boarded"].includes(
                  ownParticipant.status,
                ))) &&
            !tripExpired &&
            !tripClosed ? (
              <TripSafetyActions
                key={trip.id}
                tripId={trip.id}
                status={trip.status}
                isPreview={isPreview}
                canShare={trip.trip_mode === "driver_carpool"}
              />
            ) : null}

            <section aria-labelledby="meetup-arrival-heading" className={`fs-card p-6 sm:p-7 ${hasArrived || hasBoarded ? "ring-2 ring-[var(--fs-teal)]" : "ring-2 ring-[var(--fs-brand)]"}`}>
              <div className="mb-5">
                <div className="flex items-center gap-3">
                  <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-black ${hasArrived || hasBoarded ? "bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]" : "bg-[var(--fs-brand)] text-[var(--fs-on-brand)]"}`}>{hasArrived || hasBoarded ? "✓" : "١"}</span>
                  <h2 id="meetup-arrival-heading" className="text-xl font-black">وصلت للنقطة؟</h2>
                </div>
                <p className="mt-2 text-sm leading-7 text-[var(--fs-text-muted)]">
                  {meetupBlocked || !ownParticipant
                    ? "تسجيل الوصول مش متاح لحسابك في الرحلة دي دلوقتي."
                    : hasArrived
                      ? hasBoarded
                        ? "وصولك وركوبك متسجلين خلاص."
                        : "وصولك متسجل خلاص. بعد ما تركب فعلًا، كمّل خطوة رقم الركوب اللي تحت."
                      : "دوس الزرار لما تكون وصلت فعلًا. هنطلب إذن الموقع لو متاح، ولو رفضته أو الجهاز مش بيدعمه هنسجل وصولك عادي."}
                </p>
              </div>

              <button
                type="button"
                disabled={busy || hasArrived || !ownParticipant || meetupBlocked}
                aria-busy={busy && !hasArrived}
                onClick={() => {
                  void handleArrival();
                }}
                className="flex min-h-16 w-full items-center justify-center rounded-2xl bg-[var(--fs-brand)] px-5 py-4 text-lg font-black text-[var(--fs-on-brand)] shadow-sm transition hover:bg-[var(--fs-brand-hover)] disabled:cursor-not-allowed disabled:bg-[var(--fs-surface-2)] disabled:text-[var(--fs-text-muted)]"
              >
                {busy && !hasArrived
                  ? "ثواني، بنسجل وصولك..."
                  : hasArrived
                    ? "وصولك اتسجل ✓"
                    : "أنا عند نقطة المقابلة"}
              </button>

              {ownParticipant?.arrived_at && (
                <p className="mt-3 text-center text-xs font-semibold text-[var(--fs-text-muted)]">
                  اتسجل <time dateTime={ownParticipant.arrived_at}>{formatDateTime(ownParticipant.arrived_at)}</time>
                </p>
              )}
            </section>

            <section aria-labelledby="meetup-boarding-heading" className={`rounded-[20px] p-6 shadow-sm transition sm:p-7 ${hasBoarded ? "bg-[var(--fs-surface-1)] ring-2 ring-[var(--fs-teal)]" : hasArrived ? "bg-[var(--fs-surface-1)] ring-2 ring-[var(--fs-brand)]" : "bg-[var(--fs-surface-2)] opacity-70 ring-1 ring-[var(--fs-border-subtle)]"}`}>
              <div className="mb-5">
                <div className="flex items-center gap-3">
                  <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-black ${hasBoarded ? "bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]" : hasArrived ? "bg-[var(--fs-brand)] text-[var(--fs-on-brand)]" : "bg-[var(--fs-surface-3)] text-[var(--fs-text-muted)]"}`}>{hasBoarded ? "✓" : "٢"}</span>
                  <h2 id="meetup-boarding-heading" className="text-xl font-black">رقم الركوب السري</h2>
                  {!hasArrived && !hasBoarded && (
                    <span className="rounded-full bg-[var(--fs-surface-3)] px-2.5 py-1 text-[11px] font-black text-[var(--fs-text-muted)]">بعد تسجيل الوصول</span>
                  )}
                </div>
                <p className="mt-2 text-sm leading-7 text-[var(--fs-text-muted)]">
                  {meetupBlocked || !ownParticipant
                    ? "تأكيد الركوب بالرقم مش متاح لحسابك في الرحلة دي دلوقتي."
                    : hasBoarded
                      ? "ركوبك متأكد خلاص بالرقم."
                      : !hasArrived
                        ? "سجّل وصولك في الخطوة اللي فوق الأول، وبعد ما تركب فعلًا اكتب الكود هنا."
                        : isCreator
                          ? "إنت الكابتن — ادي الرقم السري المكوّن من ٤ أرقام للركاب بعد ما يركبوا فعلًا، ولو إنت مشارك في الرحلة أكّد ركوبك بنفس الرقم."
                          : "بعد ما تركب، اكتب الـ ٤ أرقام اللي الكابتن هيدهم لك. متكتبهمش قبل ما تركب فعلًا."}
                </p>
              </div>

              <form
                onSubmit={(event) => {
                  void handleBoarding(event);
                }}
                className="space-y-4"
              >
                <label className="block">
                  <span className="sr-only">رقم الركوب المكوّن من ٤ أرقام</span>
                  <input
                    value={pin}
                    onChange={(event) => setPin(normalizePin(event.target.value))}
                    inputMode="numeric"
                    autoComplete="off"
                    // Deliberate exception to the code-point cap
                    // pattern: PIN is normalized to ASCII digits,
                    // so UTF-16 units == code points here.
                    maxLength={4}
                    enterKeyHint="go"
                    dir="ltr"
                    placeholder="••••"
                    disabled={!hasArrived || hasBoarded || !ownParticipant || busy || meetupBlocked}
                    className="h-16 w-full rounded-2xl border-2 border-[var(--fs-border-strong)] bg-[var(--fs-input-bg)] text-center text-3xl font-black tabular-nums tracking-[0.55em] text-[var(--fs-text)] outline-none transition placeholder:tracking-[0.35em] placeholder:text-[var(--fs-text-muted)] focus:border-[var(--fs-brand)] focus:bg-[var(--fs-surface-1)] disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </label>

                {isPreview && (
                  <p className="rounded-xl bg-[var(--fs-surface-2)] p-3 text-center text-xs font-bold tabular-nums text-[var(--fs-text-muted)]">
                    للتجربة في وضع المعاينة، الرقم هو 2468
                  </p>
                )}
                {creatorPin && !meetupBlocked && (
                  <p className="rounded-xl bg-[var(--fs-success-bg)] p-3 text-center text-sm font-bold text-[var(--fs-success-text)]">
                    إنت الكابتن — رقم الركوب اللي هتديه للركاب:{" "}
                    <span dir="ltr" className="tabular-nums tracking-[0.3em]">{creatorPin}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={
                    busy ||
                    !hasArrived ||
                    hasBoarded ||
                    !ownParticipant ||
                    pin.length !== 4 ||
                    meetupBlocked
                  }
                  aria-busy={busy && hasArrived && !hasBoarded}
                  className="min-h-13 w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-3.5 font-black text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)] disabled:cursor-not-allowed disabled:bg-[var(--fs-surface-2)] disabled:text-[var(--fs-text-muted)]"
                >
                  {hasBoarded
                    ? "ركوبك اتأكد ✓"
                    : busy && hasArrived
                      ? "بنتأكد من الرقم..."
                      : "أنا ركبت، أكّد الرقم"}
                </button>
              </form>
            </section>

            {actorId && trip.creator_id === actorId &&
            (trip.status === "boarding" || trip.status === "in_progress") ? (
              <button
                type="button"
                disabled={lifecycleBusy}
                aria-busy={lifecycleBusy}
                onClick={() => void advanceLifecycleFromMeetup()}
                className="min-h-[52px] w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-3.5 font-black text-[var(--fs-on-brand)] transition hover:bg-[var(--fs-brand-hover)] disabled:opacity-60"
              >
                {lifecycleBusy
                  ? "بنحدّث حالة الرحلة…"
                  : lifecycleArmed
                    ? tripLifecycleStep(trip.status, false, trip.trip_mode)?.confirmLabel
                    : tripLifecycleStep(trip.status, false, trip.trip_mode)?.label}
              </button>
            ) : null}

            {trip.trip_mode === "driver_carpool" ? (
            <Link
              href={`/trips/${tripId}/summary`}
              className="fs-card flex items-center justify-between border-2 border-[var(--fs-success-border)] p-5 font-black text-[var(--fs-text)] transition hover:bg-[var(--fs-success-bg)]"
            >
              <span>
                <span className="block text-lg">
                  {trip.status === "completed"
                    ? "المشوار خلص — روح للحساب والتقييم"
                    : trip.status === "cancelled"
                      ? "الرحلة اتلغت — مفيش حساب ولا تسوية"
                      : "ملخص الرحلة والحساب هيظهر بعد ما المشوار يخلص"}
                </span>
                <span className="mt-1 block text-xs font-semibold text-[var(--fs-text-muted)]">
                  {trip.status === "completed"
                    ? "نصيبك، طريقة الدفع، وتأكيد التسوية"
                    : trip.status === "cancelled"
                      ? "مفيش نصيب ولا دفع ولا تسوية للرحلة دي"
                      : "الحساب والتسوية بيتحددوا بعد انتهاء المشوار"}
                </span>
              </span>
              <span aria-hidden="true" className="text-2xl">
                ←
              </span>
            </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </main>
  );
}

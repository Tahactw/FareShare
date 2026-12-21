'use client';

// Uber-style live tracking card for DRIVER trips only (Taha 2026-12-15:
// «زي أوبر» + «التراكينج ده بس لو هو راكب مع سواق»). Rendered inside the
// trip lobby under the group header. The driver starts/stops sharing;
// trip members watch the car move. Privacy: members only (RLS on
// trip_live_positions), no public link, no history — stop deletes the row.
// Design reviewed with Gemini 2026-12-15 (collapsed card, expandable map,
// plain Egyptian labels, dark tiles, stale honesty).

import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDb, getLiveSessionUserId } from '@/lib/backend';
import { createPoller } from '@/lib/polling';
import { nameInitial } from '@/lib/display-name';
import { ChevronDown, MapPin } from 'lucide-react';
import {
  fetchRoute,
  formatAge,
  formatDistance,
  formatEta,
  haversineMeters,
  parseDestinationPoint,
  TRACKING_STATE_LABELS,
  type LatLng,
  type LivePosition,
  type RouteEstimate,
  type TrackingState,
} from '@/lib/trip-tracking';

interface Props {
  tripId: string;
  currentUserId: string;
  creatorId: string;
  creatorName: string;
  vehicleId: string | null;
  destinationLabel: string;
  destinationPoint: unknown;
  meetupLabel?: string;
  meetupPoint?: unknown;
  isPreview: boolean;
}

const NEXT_STATE: Partial<Record<TrackingState, { state: TrackingState; label: string }>> = {
  en_route: { state: 'at_meetup', label: 'وصلت نقطة التجمع' },
  at_meetup: { state: 'started', label: 'ابدأ المشوار' },
  started: { state: 'arrived', label: 'وصلنا بالسلامة' },
};

const TRACKING_STATES: ReadonlySet<string> = new Set([
  'en_route',
  'at_meetup',
  'started',
  'arrived',
]);

// Rows arrive from the initial fetch and Realtime as unchecked payloads
// cast `as LivePosition`. A malformed row (string/NaN/out-of-range
// coordinates, unknown state, unparseable updated_at) would poison the
// Leaflet target, the status label/stateRef, and the stale-age math, so
// validate before applying; a bad row is ignored rather than clearing a
// good position.
function isValidLivePosition(row: LivePosition): boolean {
  return (
    Number.isFinite(row.lat) &&
    row.lat >= -90 &&
    row.lat <= 90 &&
    Number.isFinite(row.lng) &&
    row.lng >= -180 &&
    row.lng <= 180 &&
    TRACKING_STATES.has(row.state) &&
    Number.isFinite(new Date(row.updated_at).getTime())
  );
}

// Map marker/route colors come from the --fs-map-* tokens in
// globals.css (#1332), whose values are the former hardcoded hexes in
// BOTH themes, so the map is pixel-identical dark/light (unlike
// --fs-brand, which flips to a deeper orange in light). divIcon HTML
// renders in the DOM, so var() resolves there directly.
function carIconHtml(heading: number | null): string {
  const rotation = heading !== null && Number.isFinite(heading) ? heading : 0;
  return `<div style="width:38px;height:38px;border-radius:9999px;background:var(--fs-map-marker);border:2px solid var(--fs-map-marker-ring);box-shadow:0 0 0 8px var(--fs-map-marker-halo),0 4px 14px var(--fs-map-marker-shadow);display:flex;align-items:center;justify-content:center;transform:rotate(${rotation}deg)">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.5 19 20l-7-4.2L5 20 12 2.5Z" fill="var(--fs-map-marker-ink)"/></svg>
  </div>`;
}

// Leaflet's SVG renderer writes the polyline color as a presentation
// attribute, where var() does not resolve, so resolve the token to its
// computed value at draw time instead of passing var(--fs-map-marker).
function mapRouteColor(): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue('--fs-map-marker')
    .trim();
}

export default function TripLiveTracking({
  tripId,
  currentUserId,
  creatorId,
  creatorName,
  vehicleId,
  destinationLabel,
  destinationPoint,
  meetupLabel,
  meetupPoint,
  isPreview,
}: Props) {
  // Preview seeds the DRIVER state (Gemini strong round 7): the seeded
  // lobby is Karim's own trip, so his ابدأ/إيقاف مشاركة الموقع controls
  // must render — start/stop stay local simulation, no GPS/backend.
  const isDriver = isPreview || (currentUserId !== '' && currentUserId === creatorId);
  // Memoize by coordinates: parseDestinationPoint returns a fresh object
  // every render, and the 5s age clock below re-renders constantly — a
  // new destination identity each render would cancel and refire the
  // in-flight route fetch (6s OSRM timeout) before it can commit.
  const parsedDestination = parseDestinationPoint(destinationPoint);
  const destinationLat = parsedDestination?.lat;
  const destinationLng = parsedDestination?.lng;
  const destination = useMemo<LatLng | null>(
    () =>
      destinationLat === undefined || destinationLng === undefined
        ? null
        : { lat: destinationLat, lng: destinationLng },
    [destinationLat, destinationLng],
  );

  const parsedMeetup = parseDestinationPoint(meetupPoint);
  const meetupLat = parsedMeetup?.lat;
  const meetupLng = parsedMeetup?.lng;
  const meetup = useMemo<LatLng | null>(
    () =>
      meetupLat === undefined || meetupLng === undefined
        ? null
        : { lat: meetupLat, lng: meetupLng },
    [meetupLat, meetupLng],
  );

  const [position, setPosition] = useState<LivePosition | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [sharing, setSharing] = useState(isPreview);
  // Render mirror of stateRef (the advance button label reads this).
  // advanceState before the first GPS fix has no position to set, so
  // mutating only the ref left the label stale while repeat taps
  // walked the state to 'arrived' and armed the auto-stop timer.
  // Kept in lockstep with stateRef in applyRow/startSharing/
  // advanceState/stopSharing.
  const [driverState, setDriverState] = useState<TrackingState>('en_route');
  const [consentShown, setConsentShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Explicit stop whose row delete failed (after one retry): the
  // consent promise «موقعك بيتمسح» is not yet true, so this stays
  // visible with a retry affordance instead of silently clearing.
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [retryingDelete, setRetryingDelete] = useState(false);
  // Cross-tab ownership (remy-work 2026-12-17): `sharing` is per-tab
  // state, so the same driver opening this lobby in a second tab saw
  // a fresh «ابدأ مشاركة الموقع» CTA while tab A was broadcasting;
  // starting in B made both tabs upsert the same row (B resetting
  // state to en_route), and stopping in A deleted the row only for
  // B's next upsert to resurrect it — the driver believed sharing
  // was off while his exact position kept broadcasting. One tab
  // owns sharing: Web Lock held for the session where available,
  // plus a localStorage heartbeat claim every tab can see (and a
  // stop-request key so the non-owner tab can still stop the
  // broadcast reliably). No new copy: the non-owner tab reuses the
  // live-sharing header and the existing stop button.
  const [otherTabSharing, setOtherTabSharing] = useState(false);
  const ownerIdRef = useRef<string>('');
  if (!ownerIdRef.current) {
    ownerIdRef.current =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  const lockReleaseRef = useRef<(() => void) | null>(null);
  const startingRef = useRef(false);
  // Cutoff of the failed delete: retries reuse it so a restarted
  // session's newer row can never be wiped by the retry.
  const pendingDeleteCutoffRef = useRef<string | null>(null);
  // Rider read failed (network/permission): distinct from 'driver has
  // not started sharing', which an ignored fetch error used to fake
  // by clearing the position to null.
  const [loadFailed, setLoadFailed] = useState(false);
  const [route, setRoute] = useState<RouteEstimate | null>(null);
  const [vehicleLabel, setVehicleLabel] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [follow, setFollow] = useState(true);

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  // Leaflet objects kept in refs (types via typeof import to avoid SSR load).
  const leafletRef = useRef<typeof import('leaflet') | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const carMarkerRef = useRef<import('leaflet').Marker | null>(null);
  const destMarkerRef = useRef<import('leaflet').Marker | null>(null);
  const routeLineRef = useRef<import('leaflet').Polyline | null>(null);
  const animRef = useRef<number | null>(null);
  const displayedRef = useRef<LatLng | null>(null);
  const watchIdRef = useRef<number | null>(null);
  // Mirror of `sharing` for unmount/pagehide cleanup, which cannot
  // read fresh state. Set in startSharing, cleared in stopSharing.
  const sharingRef = useRef(false);
  type WakeLockSentinelLike = {
    release: () => Promise<void>;
    released?: boolean;
    addEventListener?: (type: 'release', listener: () => void) => void;
  };
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  // Generation of the wake-lock request currently on the wire, so a
  // visibility flap cannot stack duplicate requests for one session —
  // while a request from a NEW session is never blocked by a stale one.
  const wakeLockRequestRef = useRef<number | null>(null);
  // Sharing-session generation (Gemini 2026-12-15): bumped on every
  // start AND stop so async work from a previous session (in-flight
  // upsert, wake-lock request, arrived auto-stop timer, watch
  // callbacks) can tell it is stale and must not touch the new one.
  const generationRef = useRef(0);
  // Position upserts currently on the wire. stopSharing awaits these
  // before deleting, so the delete is always the last write — an
  // upsert landing after the delete would resurrect the driver's
  // exact position after he stopped sharing.
  const inFlightUpsertsRef = useRef<Set<Promise<void>>>(new Set());
  const arrivedTimerRef = useRef<number | null>(null);
  const lastSentRef = useRef<{ at: number; point: LatLng } | null>(null);
  const stateRef = useRef<TrackingState>('en_route');
  const routeFromRef = useRef<LatLng | null>(null);
  const routeDestinationRef = useRef<LatLng | null>(null);
  // Route fetch sequence + in-flight flag: position updates arrive every
  // few seconds, so effect cleanup must not cancel a fetch that is still
  // the latest request — only a newer fetch supersedes it.
  const routeSeqRef = useRef(0);
  const routeInFlightRef = useRef(false);
  const followRef = useRef(true);
  followRef.current = follow;

  const claimKey = `fs-tracking-owner-${tripId}`;
  const stopKey = `fs-tracking-stop-${tripId}`;
  const readClaim = useCallback((): { owner: string; at: number } | null => {
    try {
      const raw = window.localStorage.getItem(claimKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { owner?: unknown; at?: unknown };
      if (typeof parsed.owner !== 'string' || typeof parsed.at !== 'number') return null;
      // Heartbeat is 4s; 12s of silence = owner tab crashed/closed.
      if (Date.now() - parsed.at > 12_000) return null;
      return { owner: parsed.owner, at: parsed.at };
    } catch {
      return null;
    }
  }, [claimKey]);
  const writeClaim = useCallback(() => {
    try {
      window.localStorage.setItem(
        claimKey,
        JSON.stringify({ owner: ownerIdRef.current, at: Date.now() }),
      );
    } catch {
      // Storage unavailable: the Web Lock still guards ownership.
    }
  }, [claimKey]);
  const releaseOwnership = useCallback(() => {
    try {
      const claim = readClaim();
      if (claim && claim.owner === ownerIdRef.current) {
        window.localStorage.removeItem(claimKey);
      }
    } catch {
      // ignore
    }
    const release = lockReleaseRef.current;
    lockReleaseRef.current = null;
    release?.();
  }, [claimKey, readClaim]);
  // Acquire single-tab ownership. Resolves false when another tab
  // already owns sharing for this trip.
  const acquireOwnership = useCallback(async (): Promise<boolean> => {
    const claim = readClaim();
    if (claim && claim.owner !== ownerIdRef.current) return false;
    const locks = (
      navigator as Navigator & {
        locks?: {
          request: (
            name: string,
            options: { ifAvailable: boolean },
            callback: (lock: unknown) => Promise<void>,
          ) => Promise<void>;
        };
      }
    ).locks;
    if (locks) {
      // A just-stopped session in THIS tab releases its lock
      // asynchronously; retry briefly so an immediate restart is
      // not mistaken for another tab. A fresh claim by another tab
      // (checked above and per retry) still blocks instantly.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const retryClaim = readClaim();
        if (retryClaim && retryClaim.owner !== ownerIdRef.current) return false;
        const acquired = await new Promise<boolean>((resolve) => {
          let settled = false;
          void locks
            .request(`fs-tracking-${tripId}`, { ifAvailable: true }, async (lock) => {
              if (!lock) {
                settled = true;
                resolve(false);
                return;
              }
              settled = true;
              resolve(true);
              // Hold the lock until stop/unmount releases it.
              await new Promise<void>((release) => {
                lockReleaseRef.current = release;
              });
            })
            .catch(() => {
              if (!settled) resolve(false);
            });
        });
        if (acquired) {
          writeClaim();
          return true;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 200));
      }
      return false;
    }
    // No Web Locks (older Safari): heartbeat claim is the guard.
    writeClaim();
    return true;
  }, [readClaim, tripId, writeClaim]);

  // Screen wake lock for the sharing session. The UA auto-releases a
  // screen wake lock when the document hides (app/tab switch, power
  // button) and never re-acquires it, so requesting once at start left
  // a returning driver sharing with a screen free to sleep — GPS watch
  // delivery then stalls and riders watch a stale position. Re-request
  // on visibility return (effect below); the sentinel release event
  // clears the ref so a dead lock is never mistaken for a held one.
  const requestWakeLock = useCallback((generation: number) => {
    const current = wakeLockRef.current;
    if (current && current.released !== true) return;
    if (wakeLockRequestRef.current === generation) return;
    const wakeLock = (
      navigator as Navigator & {
        wakeLock?: {
          request: (type: 'screen') => Promise<WakeLockSentinelLike>;
        };
      }
    ).wakeLock;
    if (!wakeLock) return;
    wakeLockRequestRef.current = generation;
    wakeLock
      .request('screen')
      .then((lock) => {
        if (wakeLockRequestRef.current === generation) {
          wakeLockRequestRef.current = null;
        }
        // Stopped, restarted, or hidden again before the request
        // resolved: assigning now would leave the screen awake with
        // a lock nobody releases (or one the UA is about to drop).
        if (
          generation !== generationRef.current ||
          !sharingRef.current ||
          document.visibilityState !== 'visible'
        ) {
          void lock.release().catch(() => undefined);
          return;
        }
        lock.addEventListener?.('release', () => {
          if (wakeLockRef.current === lock) wakeLockRef.current = null;
        });
        const previous = wakeLockRef.current;
        wakeLockRef.current = lock;
        void previous?.release().catch(() => undefined);
      })
      .catch(() => {
        if (wakeLockRequestRef.current === generation) {
          wakeLockRequestRef.current = null;
        }
      });
  }, []);

  // Re-acquire the wake lock when the driver returns to the tab/app
  // mid-share (see requestWakeLock: hiding auto-releases it).
  useEffect(() => {
    if (isPreview) return;
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (!sharingRef.current) return;
      requestWakeLock(generationRef.current);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [isPreview, requestWakeLock]);
  // Auto-expand latch (Gemini 2026-12-15): the map opens by itself
  // ONLY on the first live position of a sharing session. Position
  // updates (Realtime + 8s poll) must never reopen a map the user
  // closed; the latch resets when sharing stops so a NEW session
  // auto-opens once again.
  const hadLivePosRef = useRef(false);
  // Apply sequence: bumped by every applyRow (Realtime event, local
  // stop, preview tick, a fetch that lands). A poll fetch captures it
  // at start and discards its result if it changed in flight — the
  // intervening apply already carried newer state, and a slow poll
  // that read the row before the driver stopped must never resurrect
  // the position after the Realtime DELETE cleared it (Gemini
  // 2026-12-16: sequence counter over a client-clock tombstone, which
  // clock skew could turn into a block on the next sharing session).
  const applySeqRef = useRef(0);

  const live = position !== null;
  const ageMs = position ? now - new Date(position.updated_at).getTime() : 0;
  const stale = live && ageMs > 20_000;

  // Clock for stale/age labels.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  // Vehicle card (make/model/color/plate) so riders can identify the
  // car at the meetup. vehicles RLS is own/admin only — a direct select
  // returned no row for riders, so this goes through get_trip_vehicle,
  // which exposes only the identification fields to the creator/admin/
  // live-or-completed members of this driver trip (migration
  // 20261215210000). vehicleId stays as the "this trip has a car" gate.
  useEffect(() => {
    if (isPreview) {
      // Preview seed (Gemini 2026-12-16): riders identify the car by
      // color/model/plate at the gate, so the seeded lobby must show
      // the same vehicle line the real RPC path renders.
      setVehicleLabel('هيونداي إلنترا فضي • أ ب ج ١٣٢');
      return;
    }
    if (!vehicleId || !tripId) return;
    const db = getDb();
    if (!db) return;
    let cancelled = false;
    void db
      .rpc('get_trip_vehicle', { p_trip_id: tripId })
      .then(({ data }) => {
        if (cancelled || !data) return;
        const rows = data as Array<Record<string, unknown>>;
        const row = Array.isArray(rows) ? rows[0] : undefined;
        if (!row) return;
        const parts = [row.make, row.model, row.color]
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter(Boolean)
          .join(' ');
        const plate = typeof row.plate_number === 'string' ? row.plate_number : '';
        setVehicleLabel([parts, plate].filter(Boolean).join(' • ') || null);
      });
    return () => {
      cancelled = true;
    };
  }, [isPreview, vehicleId, tripId]);

  const applyRow = useCallback((row: LivePosition | null) => {
    if (row && !isValidLivePosition(row)) return;
    applySeqRef.current += 1;
    setPosition(row);
    if (row) {
      stateRef.current = row.state;
      setDriverState(row.state);
      if (!hadLivePosRef.current) {
        // First live position of this sharing session: open the map
        // once so riders notice tracking started. Later updates
        // leave `expanded` alone — a user-closed map stays closed.
        hadLivePosRef.current = true;
        setExpanded(true);
      }
    } else {
      // Sharing stopped: re-arm the latch for the next session, but
      // do not force the map closed/open — the user's manual state
      // persists.
      hadLivePosRef.current = false;
    }
  }, []);

  // Initial fetch + Realtime subscription + polling fallback (members).
  useEffect(() => {
    if (isPreview) return;
    const db = getDb();
    if (!db || !tripId) return;
    let cancelled = false;
    let fetchInFlight = false;

    const fetchOnce = async (): Promise<boolean> => {
      // Polls never overlap: on a slow network the 8s interval would
      // otherwise stack reads whose responses can land out of order.
      // (The shared poller also dedupes; this guard covers the
      // initial fetch racing the first poll tick.)
      if (fetchInFlight) return true;
      fetchInFlight = true;
      const startSeq = applySeqRef.current;
      try {
        const { data, error: fetchError } = await db
          .from('trip_live_positions')
          .select('*')
          .eq('trip_id', tripId)
          .maybeSingle();
        if (fetchError) {
          // A failed read is not 'sharing stopped': keep the last
          // known position and say the read failed; the 8s poll
          // retries on its own. (RLS-filtered non-members get an
          // empty result, not an error — the lobby gate now keeps
          // non-confirmed participants off this card entirely.)
          if (!cancelled) setLoadFailed(true);
          return false;
        }
        if (!cancelled) setLoadFailed(false);
        // A Realtime event (or the driver's local stop) applied newer
        // state while this read was in flight: discard the stale
        // snapshot instead of overwriting it — the next poll re-reads
        // fresh state if anything was missed.
        if (cancelled || startSeq !== applySeqRef.current) return true;
        applyRow((data as LivePosition | null) ?? null);
        return true;
      } finally {
        fetchInFlight = false;
      }
    };
    void fetchOnce();

    const channel = db
      .channel(`trip-tracking-${tripId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'trip_live_positions',
          filter: `trip_id=eq.${tripId}`,
        },
        (payload) => {
          if (cancelled) return;
          if (payload.eventType === 'DELETE') applyRow(null);
          else applyRow(payload.new as LivePosition);
        },
      )
      .subscribe();

    // Polling safety net if Realtime drops (RLS still gates every read).
    // Shared poller (#939): healthy cadence stays 8s; failures back
    // off with jitter, offline / hidden tabs make zero requests, and
    // returning online / visible refreshes immediately instead of
    // waiting out the interval with a stale position/age label.
    const poller = createPoller(fetchOnce, { intervalMs: 8_000 });
    const onOffline = () => poller.pause();
    const onOnline = () => poller.resume();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') poller.resume();
      else poller.pause();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    poller.start();
    return () => {
      cancelled = true;
      poller.stop();
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      void db.removeChannel(channel);
    };
  }, [applyRow, isPreview, tripId]);

  // Preview: simulated car so the design is visible without a backend.
  useEffect(() => {
    if (!isPreview) return;
    const start: LatLng = { lat: 30.0775, lng: 31.3355 };
    const end: LatLng = destination ?? { lat: 30.0566, lng: 31.326 };
    let step = 0;
    const tick = () => {
      step = (step + 1) % 60;
      const t = step / 60;
      applyRow({
        trip_id: tripId,
        user_id: creatorId,
        lat: start.lat + (end.lat - start.lat) * t,
        lng: start.lng + (end.lng - start.lng) * t,
        heading: 200,
        speed_mps: 8,
        accuracy_m: 10,
        state: t < 0.3 ? 'en_route' : 'started',
        updated_at: new Date().toISOString(),
      });
    };
    tick();
    const timer = window.setInterval(tick, 3_000);
    return () => window.clearInterval(timer);
    // destination is derived from props; preview only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyRow, creatorId, isPreview, tripId]);

  // Before pickup the riders wait at the meetup point, so route/ETA
  // must target it — routing to the final destination pre-pickup told
  // waiting riders the car was (e.g.) 40 min away when it was 5 min
  // from the gate. After 'started' the destination is the target.
  const routeTarget =
    position && (position.state === 'en_route' || position.state === 'at_meetup')
      ? (meetup ?? destination)
      : destination;
  const routeTargetLabel =
    position && (position.state === 'en_route' || position.state === 'at_meetup') && meetup
      ? (meetupLabel ?? destinationLabel)
      : destinationLabel;

  // Route + ETA refresh when the car has moved enough.
  useEffect(() => {
    if (!position || !routeTarget) return;
    const destination = routeTarget;
    const from = { lat: position.lat, lng: position.lng };
    // The 300m guard only applies to the same destination: if the
    // destination changed (even mid-flight, car barely moved), the
    // old fetch/route points at the wrong place and must be
    // superseded now, not after the car moves 300m.
    const sameDestination =
      routeDestinationRef.current !== null &&
      routeDestinationRef.current.lat === destination.lat &&
      routeDestinationRef.current.lng === destination.lng;
    if (
      sameDestination &&
      routeFromRef.current &&
      haversineMeters(routeFromRef.current, from) < 300 &&
      (route || routeInFlightRef.current)
    ) {
      return;
    }
    routeFromRef.current = from;
    routeDestinationRef.current = destination;
    routeInFlightRef.current = true;
    const seq = ++routeSeqRef.current;
    void fetchRoute(from, destination).then((estimate) => {
      if (routeSeqRef.current !== seq) return;
      routeInFlightRef.current = false;
      setRoute(estimate);
    });
  }, [routeTarget, position, route]);

  // Keep the target marker on the current route target (meetup before
  // pickup, destination after) instead of pinning the destination.
  useEffect(() => {
    if (!routeTarget || !destMarkerRef.current) return;
    destMarkerRef.current.setLatLng([routeTarget.lat, routeTarget.lng]);
    destMarkerRef.current.setTooltipContent(routeTargetLabel);
  }, [routeTarget, routeTargetLabel]);

  // Sharing stopped: the map host unmounts (empty state replaces it),
  // so tear the Leaflet map down or mapRef would point at a detached
  // node and the next session would reopen onto a blank map.
  useEffect(() => {
    if (live || !mapRef.current) return;
    mapRef.current.remove();
    mapRef.current = null;
    carMarkerRef.current = null;
    destMarkerRef.current = null;
    routeLineRef.current = null;
  }, [live]);

  // Map lifecycle: create once expanded + live; kept mounted (hidden)
  // while closed so explicit reopen restores the same live map.
  useEffect(() => {
    if (!expanded || !live || !mapHostRef.current) return;
    let cancelled = false;
    void (async () => {
      const L = (await import('leaflet')).default;
      if (cancelled || !mapHostRef.current) return;
      leafletRef.current = L;
      if (!mapRef.current) {
        const map = L.map(mapHostRef.current, {
          zoomControl: false,
          attributionControl: true,
          scrollWheelZoom: false,
          dragging: true,
        });
        L.tileLayer(
          'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          {
            attribution: '&copy; OpenStreetMap',
            maxZoom: 19,
          },
        ).addTo(map);
        L.control.zoom({ position: 'bottomleft' }).addTo(map);
        mapRef.current = map;
        const center = displayedRef.current ??
          (position ? { lat: position.lat, lng: position.lng } : null);
        if (center) map.setView([center.lat, center.lng], 15);
        const markerTarget = routeTarget ?? destination;
        if (markerTarget && !destMarkerRef.current) {
          destMarkerRef.current = L.marker([markerTarget.lat, markerTarget.lng], {
            icon: L.divIcon({
              className: '',
              html: '<div style="width:16px;height:16px;border-radius:4px;background:var(--fs-map-marker-ring);border:3px solid var(--fs-map-marker);box-shadow:0 2px 8px var(--fs-map-dest-shadow)"></div>',
              iconSize: [16, 16],
              iconAnchor: [8, 8],
            }),
          })
            .addTo(map)
            .bindTooltip(routeTargetLabel, { direction: 'top' });
        }
      }
      window.setTimeout(() => mapRef.current?.invalidateSize(), 60);
    })();
    return () => {
      cancelled = true;
    };
    // position/destination read for initial centering only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, live]);

  // Smooth marker movement: interpolate instead of teleporting (Uber feel).
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!expanded || !position || !L || !map) return;
    const target: LatLng = { lat: position.lat, lng: position.lng };
    if (!carMarkerRef.current) {
      carMarkerRef.current = L.marker([target.lat, target.lng], {
        icon: L.divIcon({
          className: '',
          html: carIconHtml(position.heading),
          iconSize: [38, 38],
          iconAnchor: [19, 19],
        }),
        zIndexOffset: 1000,
      }).addTo(map);
      displayedRef.current = target;
      if (followRef.current) map.setView([target.lat, target.lng], Math.max(map.getZoom(), 15));
      return;
    }
    carMarkerRef.current.setIcon(
      L.divIcon({
        className: '',
        html: carIconHtml(position.heading),
        iconSize: [38, 38],
        iconAnchor: [19, 19],
      }),
    );
    const from = displayedRef.current ?? target;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || haversineMeters(from, target) > 2000) {
      carMarkerRef.current.setLatLng([target.lat, target.lng]);
      displayedRef.current = target;
      if (followRef.current) map.panTo([target.lat, target.lng]);
      return;
    }
    if (animRef.current) window.cancelAnimationFrame(animRef.current);
    const startedAt = performance.now();
    const duration = 1100;
    const step = (t: number) => {
      const k = Math.min(1, (t - startedAt) / duration);
      const eased = 1 - (1 - k) ** 3;
      const point = {
        lat: from.lat + (target.lat - from.lat) * eased,
        lng: from.lng + (target.lng - from.lng) * eased,
      };
      carMarkerRef.current?.setLatLng([point.lat, point.lng]);
      displayedRef.current = point;
      if (followRef.current && k === 1) map.panTo([target.lat, target.lng]);
      if (k < 1) animRef.current = window.requestAnimationFrame(step);
    };
    animRef.current = window.requestAnimationFrame(step);
  }, [expanded, position]);

  // Route polyline.
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!expanded || !route || !L || !map) return;
    const latLngs = route.points.map(
      (point) => [point.lat, point.lng] as [number, number],
    );
    if (routeLineRef.current) {
      routeLineRef.current.setLatLngs(latLngs);
      routeLineRef.current.setStyle({
        color: mapRouteColor(),
        dashArray: route.approximate ? '6 8' : undefined,
      });
    } else {
      routeLineRef.current = L.polyline(latLngs, {
        color: mapRouteColor(),
        weight: 4,
        opacity: 0.9,
        dashArray: route.approximate ? '6 8' : undefined,
      }).addTo(map);
    }
  }, [expanded, route]);

  const upsertPosition = useCallback(
    (coords: GeolocationCoordinates, state: TrackingState): Promise<void> => {
      const generation = generationRef.current;
      const task = (async () => {
        const db = getDb();
        if (!db) return;
        const { error: upsertError } = await db
          .from('trip_live_positions')
          .upsert(
            {
              trip_id: tripId,
              user_id: currentUserId,
              lat: coords.latitude,
              lng: coords.longitude,
              heading:
                coords.heading !== null && Number.isFinite(coords.heading)
                  ? coords.heading
                  : null,
              speed_mps:
                coords.speed !== null && Number.isFinite(coords.speed)
                  ? coords.speed
                  : null,
              accuracy_m: Number.isFinite(coords.accuracy) ? coords.accuracy : null,
              state,
            },
            { onConflict: 'trip_id' },
          );
        // A stopped/restarted session owns the error line now; a
        // stale upsert must not graft its result onto it.
        if (generation !== generationRef.current) return;
        if (upsertError) {
          setError('موقعك مش بيتبعت دلوقتي — اتأكد من النت، وهنحاول تاني لوحدنا مع التحديث الجاي.');
        } else {
          setError(null);
        }
      })();
      // Registered synchronously, before any await, so a stop
      // pressed in the same tick still waits for this write.
      inFlightUpsertsRef.current.add(task);
      void task.finally(() => {
        inFlightUpsertsRef.current.delete(task);
      });
      return task;
    },
    [currentUserId, tripId],
  );

  // Proven position-row delete for the three reporting stop paths.
  // A bare delete resolves error=null on 0 matched rows — both when
  // the row is already gone and when the RLS delete policy
  // (user_id = current_auth_user_id()) fails on an expired/switched
  // session, leaving the exact position member-readable until the
  // 15-minute stale-hide while the UI claims sharing stopped.
  // .select('trip_id') is the proof: >=1 returned row means deleted.
  // 0 rows is split by an oracle re-read (the sharing creator always
  // SELECT-sees their own row — no freshness/status condition on that
  // branch) plus a live-session check, mirroring the profile unblock
  // oracle: oracle empty + session still the driver = genuinely
  // already gone; oracle row present, oracle error, or a dead/
  // switched session = deletion unproven (truthy return). The cutoff
  // filters both queries so a restarted session's newer row is never
  // deleted or mistaken for the old one. Returns null only on proof.
  const deletePositionRowProven = useCallback(
    async (cutoff: string): Promise<unknown> => {
      const db = getDb();
      if (!db) return new Error('position delete unavailable');
      try {
        let query = db
          .from('trip_live_positions')
          .delete()
          .eq('trip_id', tripId)
          .lte('updated_at', cutoff);
        if (currentUserId) query = query.eq('user_id', currentUserId);
        const { data: deleted, error: deleteError } =
          await query.select('trip_id');
        if (deleteError) return deleteError;
        if (deleted && deleted.length > 0) return null;
        let oracleQuery = db
          .from('trip_live_positions')
          .select('trip_id')
          .eq('trip_id', tripId)
          .lte('updated_at', cutoff);
        if (currentUserId)
          oracleQuery = oracleQuery.eq('user_id', currentUserId);
        const { data: oracleRows, error: oracleError } =
          await oracleQuery.limit(1);
        if (oracleError) return oracleError;
        if (oracleRows && oracleRows.length > 0)
          return new Error('position row still present after delete');
        // Oracle round-trip proved the network works, so the live
        // session read is meaningful here (never a bare session check
        // in a catch): only a still-live driver session may read an
        // empty oracle as already-gone.
        const liveSessionUserId = await getLiveSessionUserId();
        return liveSessionUserId === currentUserId
          ? null
          : new Error('position delete unproven: session changed');
      } catch (deleteError) {
        return deleteError;
      }
    },
    [currentUserId, tripId],
  );

  const stopSharing = useCallback(
    async (deleteRow: boolean) => {
      const generation = ++generationRef.current;
      // Sharing is off from this instant: watch callbacks check
      // sharingRef/generation before dispatching anything new.
      sharingRef.current = false;
      releaseOwnership();
      setSharing(false);
      stateRef.current = 'en_route';
      setDriverState('en_route');
      // Gemini Hydrogen 2026-12-16: idle = map collapsed so the chat
      // rises above the fold, and the local position clears NOW —
      // the driver must never keep seeing «آخر موقع من ٤٩ ثانية»
      // after stopping. The row delete below is still last-write
      // guarded against in-flight upserts.
      setExpanded(false);
      if (deleteRow) applyRow(null);
      if (arrivedTimerRef.current !== null) {
        window.clearTimeout(arrivedTimerRef.current);
        arrivedTimerRef.current = null;
      }
      if (watchIdRef.current !== null) {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      const wakeLock = wakeLockRef.current;
      wakeLockRef.current = null;
      void wakeLock?.release().catch(() => undefined);
      if (deleteRow && !isPreview) {
        // Wait out position writes already on the wire so the
        // delete below is the last write. Without this, an upsert
        // sent just before stopping lands after the delete and
        // resurrects the driver's exact position for trip members
        // until the 15-minute stale-hide — breaking «أول ما تقفل
        // المشاركة موقعك بيتمسح».
        await Promise.allSettled([...inFlightUpsertsRef.current]);
        // Restarted while waiting: the new session owns the row
        // now (its upserts overwrite it); deleting here would wipe
        // the live session the driver just started.
        if (generation !== generationRef.current) return;
        // The generation check alone cannot cover a restart AFTER
        // this point, while the delete is on the wire: the new
        // session's first upsert can commit and then this delete
        // lands and wipes the live row (riders see not-sharing
        // until the next throttled upsert). Mirror the unmount
        // delete's updated_at cutoff, captured in this same
        // synchronous block as the generation check + dispatch so
        // no restart can interleave: a restarted row is
        // server-stamped after the cutoff and survives. Residual
        // client/server clock skew is the same one the unmount
        // delete accepts (clock ahead can still wipe a fast
        // restart; clock behind can leave the row until the
        // 15-minute SELECT stale-hide).
        const cutoff = new Date().toISOString();
        if (getDb()) {
          // Explicit stop is the one delete path that can report
          // failure: ignoring it left the exact position readable
          // by members until the 15-minute stale-hide while the
          // driver believed «موقعك بيتمسح» (Gemini 2026-12-17).
          // Proven delete: a 0-row RLS-blocked delete is failure too.
          let deleteError = await deletePositionRowProven(cutoff);
          if (deleteError)
            deleteError = await deletePositionRowProven(cutoff);
          if (deleteError && generation === generationRef.current) {
            pendingDeleteCutoffRef.current = cutoff;
            setDeleteFailed(true);
            setError(
              'قفلنا المشاركة من عندك، بس لسه مش متأكدين إن موقعك اتمسح من السيرفر. جرّب تمسحه تاني.',
            );
          }
        }
        if (generation === generationRef.current) applyRow(null);
      }
    },
    [applyRow, deletePositionRowProven, isPreview, releaseOwnership],
  );

  // Leaving the lobby ends sharing (the watch dies with the
  // component), so the consent promise — «أول ما تقفل المشاركة
  // موقعك بيتمسح» — must hold here too, not only on the explicit
  // stop button: delete the row and release the wake lock on
  // unmount and on real pagehide (tab/app close). The updated_at
  // cutoff is the race guard: a remount + restart upserts a row
  // stamped after the cutoff, so this delete can never wipe a
  // newer sharing session. pagehide with persisted=true is a
  // bfcache freeze (back navigation may restore this exact
  // component still sharing), so it must not delete. The delete
  // is best-effort on unload — the 15-minute stale-hide in the
  // SELECT policy remains the backstop if the request is dropped.
  useEffect(() => {
    const deleteOwnRow = () => {
      if (!sharingRef.current || isPreview) return;
      sharingRef.current = false;
      releaseOwnership();
      const db = getDb();
      if (!db) return;
      void db
        .from('trip_live_positions')
        .delete()
        .eq('trip_id', tripId)
        .eq('user_id', currentUserId)
        .lte('updated_at', new Date().toISOString())
        .then(() => undefined);
    };
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) deleteOwnRow();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      if (watchIdRef.current !== null) {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (arrivedTimerRef.current !== null) {
        window.clearTimeout(arrivedTimerRef.current);
        arrivedTimerRef.current = null;
      }
      if (animRef.current) window.cancelAnimationFrame(animRef.current);
      void wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
      deleteOwnRow();
      // Unmount without sharing (e.g. identity invalidation cleared
      // the lobby): never leak a held lock/claim.
      releaseOwnership();
    };
  }, [currentUserId, isPreview, releaseOwnership, tripId]);

  // Ownership heartbeat + cross-tab signals. The owner refreshes
  // its claim every 4s; every driver tab watches the claim (storage
  // event for instant updates, 4s re-check so a crashed owner's
  // expired claim clears even with no event) and the stop-request
  // key (non-owner tab's stop button).
  const stopSharingRef = useRef(stopSharing);
  stopSharingRef.current = stopSharing;
  useEffect(() => {
    if (isPreview || !isDriver) return;
    const syncOtherTab = () => {
      const claim = readClaim();
      setOtherTabSharing(
        Boolean(claim && claim.owner !== ownerIdRef.current && !sharingRef.current),
      );
    };
    syncOtherTab();
    const onStorage = (event: StorageEvent) => {
      if (event.key === claimKey) syncOtherTab();
      if (event.key === stopKey && sharingRef.current) {
        void stopSharingRef.current(true);
      }
    };
    window.addEventListener('storage', onStorage);
    const timer = window.setInterval(() => {
      if (sharingRef.current) writeClaim();
      syncOtherTab();
    }, 4_000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.clearInterval(timer);
    };
  }, [claimKey, isDriver, isPreview, readClaim, stopKey, writeClaim]);

  // Stop from the non-owner tab: signal the owner tab to stop its
  // watch, and delete the row now (same user, RLS allows it) so the
  // position is wiped even if the owner tab is frozen. The claim
  // clearing (owner stop) or expiry (owner dead) flips this tab
  // back to the normal start CTA via the effect above.
  const requestStopFromOtherTab = useCallback(() => {
    try {
      window.localStorage.setItem(stopKey, String(Date.now()));
    } catch {
      // ignore; the delete below still wipes the row
    }
    const db = getDb();
    if (!db) return;
    // Mirror stopSharing's delete reporting: discarding the result
    // left the exact position member-readable until the 15-minute
    // stale-hide while the driver believed sharing had stopped, and
    // this button exists precisely for a frozen/dead owner tab that
    // will never wipe the row itself. The cutoff + generation are
    // captured before dispatch so a failure landing after a restart
    // in this tab writes nothing (a restarted row is stamped after
    // the cutoff and survives the retry delete).
    const cutoff = new Date().toISOString();
    const generation = generationRef.current;
    void (async () => {
      // Proven delete: a 0-row RLS-blocked delete is failure too.
      let deleteError = await deletePositionRowProven(cutoff);
      if (deleteError) deleteError = await deletePositionRowProven(cutoff);
      if (deleteError && generation === generationRef.current) {
        pendingDeleteCutoffRef.current = cutoff;
        setDeleteFailed(true);
        setError(
          'قفلنا المشاركة من عندك، بس لسه مش متأكدين إن موقعك اتمسح من السيرفر. جرّب تمسحه تاني.',
        );
      }
    })();
  }, [deletePositionRowProven, stopKey]);

  const retryDelete = useCallback(async () => {
    const cutoff = pendingDeleteCutoffRef.current;
    if (!cutoff || retryingDelete) return;
    if (!getDb()) return;
    setRetryingDelete(true);
    try {
      // Proven delete: only clear the failure state when deletion
      // (or genuine already-gone) is actually proven — a 0-row
      // RLS-blocked retry must keep the retry UI armed.
      const deleteError = await deletePositionRowProven(cutoff);
      if (!deleteError) {
        pendingDeleteCutoffRef.current = null;
        setDeleteFailed(false);
        setError(null);
      }
    } finally {
      setRetryingDelete(false);
    }
  }, [deletePositionRowProven, retryingDelete]);

  const startSharing = useCallback(async () => {
    if (isPreview) {
      // Seeded simulation only: flip the control state, never GPS.
      setError(null);
      setDeleteFailed(false);
      setConsentShown(false);
      sharingRef.current = true;
      setSharing(true);
      setExpanded(true);
      return;
    }
    // Idempotent: a double-tap before re-render must not leak the
    // first watch (stop would clear only the latest, and the leaked
    // watch would keep sending the driver's position after stop).
    if (sharingRef.current || startingRef.current) return;
    startingRef.current = true;
    const ownsSharing = await acquireOwnership();
    startingRef.current = false;
    if (!ownsSharing) {
      // Another tab of the same driver is broadcasting; this tab
      // shows the live state + stop button instead of a second
      // competing watch (see otherTabSharing).
      setOtherTabSharing(true);
      setConsentShown(false);
      return;
    }
    setError(null);
    setDeleteFailed(false);
    pendingDeleteCutoffRef.current = null;
    if (!('geolocation' in navigator)) {
      setError('جهازك مش بيدعم تحديد الموقع من المتصفح.');
      return;
    }
    const generation = ++generationRef.current;
    if (arrivedTimerRef.current !== null) {
      window.clearTimeout(arrivedTimerRef.current);
      arrivedTimerRef.current = null;
    }
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    // Force the first fix of the new session out immediately instead
    // of throttling it against the previous session's last send.
    lastSentRef.current = null;
    stateRef.current = 'en_route';
    setDriverState('en_route');
    sharingRef.current = true;
    setSharing(true);
    // Map stays collapsed until the first live fix lands (Gemini
    // Hydrogen 2026-12-16: idle collapsed, auto-open on live).
    // applyRow's latch opens it once on that first position.
    // Keep the screen awake while sharing where supported (PWA honesty:
    // background tracking is not promised anywhere in the copy).
    requestWakeLock(generation);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (geoPosition) => {
        if (generation !== generationRef.current || !sharingRef.current) return;
        const { coords } = geoPosition;
        const point = { lat: coords.latitude, lng: coords.longitude };
        const last = lastSentRef.current;
        const nowMs = Date.now();
        // Battery-conscious: send at most every 4s, or on 20m+ movement.
        if (
          last &&
          nowMs - last.at < 4_000 &&
          haversineMeters(last.point, point) < 20
        ) {
          return;
        }
        lastSentRef.current = { at: nowMs, point };
        void upsertPosition(coords, stateRef.current);
      },
      (geoError) => {
        if (generation !== generationRef.current || !sharingRef.current) return;
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setError('قفلنا المشاركة عشان إذن الموقع مرفوض — اسمح بتحديد الموقع (GPS) من إعدادات المتصفح وابدأ المشاركة تاني.');
          void stopSharing(true);
        } else {
          setError('مش قادرين نحدد موقعك دلوقتي — اتأكد إن الـ GPS شغال، وهنفضل نحاول طول ما المشاركة مفتوحة.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
  }, [acquireOwnership, isPreview, requestWakeLock, stopSharing, upsertPosition]);

  const advanceState = useCallback(() => {
    const next = NEXT_STATE[stateRef.current];
    if (!next) return;
    stateRef.current = next.state;
    setDriverState(next.state);
    if (position) {
      setPosition({ ...position, state: next.state });
    }
    // Push the new state immediately with the last known point.
    const last = lastSentRef.current;
    if (last) {
      void upsertPosition(
        {
          latitude: last.point.lat,
          longitude: last.point.lng,
          heading: position?.heading ?? null,
          speed: position?.speed_mps ?? null,
          accuracy: position?.accuracy_m ?? 0,
        } as GeolocationCoordinates,
        next.state,
      );
    }
    if (next.state === 'arrived') {
      // Show «وصلتوا بالسلامة» briefly, then wipe the position row.
      // Generation-guarded + cleared on stop/start: a manual stop
      // and restart inside the 4s must not have this timer kill the
      // new session.
      const generation = generationRef.current;
      if (arrivedTimerRef.current !== null) {
        window.clearTimeout(arrivedTimerRef.current);
      }
      arrivedTimerRef.current = window.setTimeout(() => {
        arrivedTimerRef.current = null;
        if (generation === generationRef.current && sharingRef.current) {
          void stopSharing(true);
        }
      }, 4_000);
    }
  }, [position, stopSharing, upsertPosition]);

  const statusLabel = live
    ? TRACKING_STATE_LABELS[position.state]
    : 'المشاركة مش شغالة دلوقتي';
  const etaPill =
    live && route && (position.state === 'en_route' || position.state === 'started')
      ? `${stale ? 'حسب آخر موقع معروف • ' : ''}حوالي ${formatEta(route.durationSeconds)} ${position.state === 'en_route' && meetup ? 'لنقطة التجمع' : 'للوجهة'} • ${formatDistance(route.distanceMeters)}${route.approximate ? ' • تقريبي' : ''}`
      : null;

  return (
    <section
      aria-label="تتبع الرحلة المباشر"
      className="fs-card shrink-0 overflow-hidden rounded-[20px]"
    >
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-controls="trip-live-tracking-panel"
        className="tap flex min-h-[44px] w-full items-center justify-between gap-2.5 px-3.5 py-1.5 text-start transition-transform active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand)] motion-reduce:transition-none"
      >
        <span aria-hidden="true" className="relative flex h-2.5 w-2.5 shrink-0">
          {live && !stale ? (
            <span className="absolute inline-flex h-full w-full rounded-full bg-[var(--fs-success)] opacity-75 motion-safe:animate-ping" />
          ) : null}
          <span
            className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
              live && !stale ? 'bg-[var(--fs-success)]' : 'bg-[var(--fs-text-subtle)]'
            }`}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block whitespace-nowrap text-[13.5px] font-bold leading-5">
            {isDriver
              ? sharing || otherTabSharing
                ? stale || error
                  ? 'تنبيه: الموقع مش بيتحدّث دلوقتي • راجع الشبكة والـ GPS أو اقفل المشاركة'
                  : !sharing && otherTabSharing
                    ? 'المشاركة شغالة من تبويب تاني • الأعضاء المؤكدين شايفين مكانك'
                    : live
                      ? 'بث مباشر شغّال • الأعضاء المؤكدين في رحلتك شايفين مكانك'
                      : 'بنحدد موقعك…'
                : 'مشاركة الموقع المباشر مقفولة'
              : live && !stale
                ? `بيتابع العربية • ${statusLabel}`
                : live
                  ? 'آخر موقع معروف للسواق'
                  : loadFailed
                    ? 'مش قادرين نجيب موقع السواق دلوقتي'
                    : 'السواق مش بيشارك موقعه دلوقتي'}
          </span>
          {/* No truncate: the privacy line must read in full (Gemini
              Hydrogen 2026-12-16 P0 — it was clipped with …). */}
          <span className="block whitespace-nowrap text-[11px] font-semibold leading-4 text-[var(--fs-text-muted)]">
            {isDriver
              ? sharing || otherTabSharing
                ? !sharing && otherTabSharing
                  ? 'تقدر تقفل المشاركة من هنا • مفيش سجل مواقع بيتحفظ.'
                  : 'خلي التطبيق مفتوح قدامك • مفيش سجل مواقع بيتحفظ.'
                : 'شغّل المشاركة لما تتحرك عشان الركاب يشوفوك على الخريطة — طول ما التطبيق مفتوح قدامك بس.'
              : live
                ? stale
                  ? loadFailed
                    ? `آخر تحديث ${formatAge(ageMs)} — مش قادرين نحدّث الموقع دلوقتي، هنحاول تاني لوحدنا.`
                    : `آخر تحديث ${formatAge(ageMs)} — يمكن شبكة السواق ضعيفة أو تطبيقه في الخلفية.`
                  : 'الأعضاء المؤكدين في الرحلة بس • مفيش سجل مواقع'
                : loadFailed
                  ? 'اتأكد من النت — هنحاول نجيب الموقع تاني لوحدنا.'
                  : 'لما السواق يشغّل التتبع، عربيته هتظهر لك هنا (للأعضاء المؤكدين بس).'}
          </span>
        </span>
        {etaPill ? (
          <span dir="ltr" className="shrink-0 rounded-full bg-[var(--fs-orange-soft)] px-3 py-1 text-[12px] font-bold text-[var(--fs-brand-text)] tabular-nums">
            {etaPill}
          </span>
        ) : null}
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1 rounded-full border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] text-[12px] font-bold text-[var(--fs-brand-text)]">
          {!expanded && live ? (
            <span
              className="h-1.5 w-1.5 rounded-full bg-[var(--fs-success)] motion-safe:animate-ping"
              aria-hidden="true"
            />
          ) : null}
          <span className="sr-only">{expanded ? 'اقفل الخريطة' : 'افتح الخريطة'}</span>
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {isPreview ? (
        <p className="mx-4 mb-3 rounded-xl bg-[var(--fs-orange-soft)] px-3 py-2 text-center text-[13px] font-semibold leading-6">
          معاينة تجريبية — الموقع والعربية اللي شايفهم للعرض بس، مفيش بث
          حقيقي ومحدش شايف موقعك.
        </p>
      ) : null}

      {deleteFailed ? (
        <div className="mx-4 mb-3 rounded-xl bg-[var(--fs-danger-alert-bg-faint)] px-3 py-2.5">
          <p role="alert" className="text-center text-[14px] font-semibold text-[var(--fs-danger)]">
            {error}
          </p>
          <button
            type="button"
            disabled={retryingDelete}
            aria-busy={retryingDelete || undefined}
            onClick={() => void retryDelete()}
            className="tap mx-auto mt-2 flex h-11 items-center justify-center rounded-2xl border border-[var(--fs-danger-alert-border-strong)] bg-[var(--fs-danger-alert-bg-faint)] px-5 text-[15px] font-bold text-[var(--fs-danger)] transition active:scale-[0.985] disabled:opacity-50"
          >
            حاول مسح الموقع تاني
          </button>
        </div>
      ) : !expanded && error ? (
        <p role="alert" className="mx-4 mb-3 rounded-xl bg-[var(--fs-danger-alert-bg-faint)] px-3 py-2 text-center text-[14px] font-semibold text-[var(--fs-danger)]">
          {error}
        </p>
      ) : null}

      {vehicleLabel && !expanded ? (
        <p className="mx-4 mb-3 rounded-xl bg-[var(--fs-surface-2)] px-3 py-2 text-[14px] font-semibold tabular-nums">
          <span className="text-[var(--fs-text-muted)]">العربية: </span>
          {vehicleLabel}
        </p>
      ) : null}

      {/* Gemini round 4: the compact driver-idle strip must expose the
          start CTA itself; previously it only existed inside the expanded
          section, so a collapsed strip showed just «افتح الخريطة». */}
      {!expanded && isDriver && !sharing && otherTabSharing ? (
        <div className="px-4 pb-4">
          <button
            type="button"
            onClick={requestStopFromOtherTab}
            className="tap flex h-11 w-full items-center justify-center rounded-2xl border border-[var(--fs-danger-alert-border-strong)] bg-[var(--fs-danger-alert-bg-faint)] px-4 text-[15px] font-bold text-[var(--fs-danger)] transition active:scale-[0.985]"
          >
            إيقاف مشاركة الموقع
          </button>
        </div>
      ) : null}
      {!expanded && isDriver && !sharing && !otherTabSharing ? (
        <div className="px-4 pb-4">
          <button
            type="button"
            onClick={() => {
              setConsentShown(true);
              setExpanded(true);
            }}
            className="tap flex h-11 w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
          >
            ابدأ مشاركة الموقع
          </button>
        </div>
      ) : null}

      {/* Kept mounted while closed (hidden, not unmounted): unmounting
          destroyed the Leaflet host div while mapRef kept pointing at
          the detached node, so an explicit reopen showed a blank map.
          Hidden keeps map/marker/route alive; the lifecycle effect
          invalidateSize()s on reopen. */}
      <div id="trip-live-tracking-panel" className={expanded ? 'border-t border-[var(--fs-border-subtle)]' : 'hidden'}>
          {live ? (
            <div className="relative h-[96px] overflow-hidden bg-[var(--fs-surface-2)]">
              {/* Street-grid fallback (Gemini strong round 5): when tiles
                  fail or are still loading the map must read as a map,
                  not a solid black rectangle. Tiles paint over it. */}
              <svg
                aria-hidden="true"
                className="absolute inset-0 h-full w-full"
                preserveAspectRatio="none"
                viewBox="0 0 400 96"
              >
                <defs>
                  <pattern id="fs-street-grid" width="34" height="34" patternUnits="userSpaceOnUse">
                    <path d="M34 0H0V34" fill="none" stroke="var(--fs-border-strong)" strokeWidth="1" opacity="0.55" />
                  </pattern>
                </defs>
                <rect width="400" height="96" fill="url(#fs-street-grid)" />
                <path d="M-10 118 C 90 96, 180 74, 410 22" fill="none" stroke="var(--fs-border-strong)" strokeWidth="7" opacity="0.5" />
                <path d="M60 158 C 110 92, 210 60, 330 -12" fill="none" stroke="var(--fs-border-strong)" strokeWidth="5" opacity="0.4" />
                <path d="M-10 44 C 120 58, 260 96, 410 128" fill="none" stroke="var(--fs-border-strong)" strokeWidth="4" opacity="0.35" />
              </svg>
              <div
                ref={mapHostRef}
                dir="ltr"
                style={{ backgroundColor: 'transparent' }}
                className="relative z-[1] h-[96px] w-full [&_.leaflet-control-attribution]:!text-[9px] [&_.leaflet-control-attribution]:opacity-80 [&_.leaflet-control-zoom]:hidden"
                aria-label={`${stale ? 'خريطة آخر موقع معروف للسواق' : 'خريطة موقع السواق المباشر'}${routeTargetLabel ? ` في الطريق إلى ${routeTargetLabel}` : ''}`}
              />
              {etaPill ? (
                <span dir="ltr" className="absolute start-3 top-3 z-[500] rounded-full border border-[var(--fs-border-subtle)] px-3 py-1.5 text-[12px] font-bold text-[var(--fs-text)] shadow-[var(--fs-shadow-card)] backdrop-blur-md tabular-nums [background:color-mix(in_srgb,var(--fs-surface-1)_92%,transparent)]">
                  {etaPill}
                </span>
              ) : null}
            </div>
          ) : (
            <div className="px-5 py-6 text-center">
              <MapPin className="mx-auto h-7 w-7 text-[var(--fs-text-subtle)]" aria-hidden="true" />
              <p className="mx-auto mt-3 max-w-[320px] text-[14px] font-semibold leading-7 text-[var(--fs-text-muted)]">
                {isDriver
                  ? 'الركاب هيشوفوا عربيتك على الخريطة أول ما موقعك يوصل، طول ما التطبيق مفتوح قدامك، وتقدر تقفل المشاركة في أي وقت.'
                  : loadFailed
                    ? 'مش قادرين نجيب موقع السواق دلوقتي — اتأكد من النت وهنحاول تاني لوحدنا.'
                    : 'لما السواق يبدأ مشاركة موقعه، هتشوف عربيته هنا على الخريطة طول ما المشاركة شغالة والتطبيق مفتوح عنده.'}
              </p>
              <p className="mt-2 text-[12px] font-semibold text-[var(--fs-text-subtle)]">
                الأعضاء المؤكدين في الرحلة بس اللي شايفين — مفيش لينك خارجي ولا تسجيل لخط السير
              </p>
            </div>
          )}

          {/* #987: tracking controls live in a dedicated bar BELOW the
              map frame (Google Maps/Careem pattern) — never floating
              over the map or the chat quick-replies below. */}
          {live ? (
            <div className="flex items-center justify-between gap-2.5 border-t border-[var(--fs-border-subtle)] px-3.5 py-2">
              <span className="min-w-0 truncate text-[12.5px] font-bold text-[var(--fs-text-muted)]">
                {statusLabel}
              </span>
              <button
                type="button"
                onClick={() => setFollow((value) => !value)}
                aria-pressed={follow}
                aria-label={
                  isDriver
                    ? follow
                      ? 'إيقاف متابعة موقعك على الخريطة'
                      : 'متابعة موقعك على الخريطة'
                    : follow
                      ? 'إيقاف متابعة العربية على الخريطة'
                      : 'متابعة العربية على الخريطة'
                }
                className={`tap min-h-[44px] shrink-0 rounded-xl border px-3 text-[12px] font-bold transition active:scale-95 ${
                  follow
                    ? 'border-[var(--fs-brand)] text-[var(--fs-brand-text)]'
                    : 'border-[var(--fs-border-subtle)] text-[var(--fs-text)]'
                }`}
              >
                {isDriver ? (follow ? 'بيتابع موقعك' : 'تابع موقعك') : follow ? 'بيتابع العربية' : 'تابع العربية'}
              </button>
            </div>
          ) : null}

          {/* Driver/car card pinned under the map (Uber pattern). */}
          <div className="flex items-center gap-2.5 px-3.5 py-1">
            <div
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[image:var(--fs-brand-grad)] text-[13px] font-bold text-[var(--fs-on-brand)]"
            >
              {nameInitial(creatorName, 'س')}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-bold leading-[18px]">
                {creatorName || 'السواق'}{' '}
                <span className="fs-trust-chip fs-trust-chip-verified ms-1 !rounded-full !px-2 !py-0.5 !text-[11px] align-middle">
                  ✓ سواق موثّق
                </span>
              </p>
              <p className="truncate text-[13px] font-semibold leading-[18px] tabular-nums">
                {vehicleLabel ??
                  (vehicleId
                    ? 'بيانات العربية مش ظاهرة دلوقتي'
                    : 'مفيش عربية مربوطة بالرحلة دي لسه')}
              </p>
            </div>
            {etaPill ? (
              <span dir="ltr" className="shrink-0 rounded-full bg-[var(--fs-orange-soft)] px-3 py-1 text-[12px] font-bold text-[var(--fs-brand-text)] tabular-nums">{etaPill}</span>
            ) : null}
          </div>

          {error && !deleteFailed ? (
            <p role="alert" className="mx-4 mb-3 rounded-xl bg-[var(--fs-danger-alert-bg-faint)] px-3 py-2 text-center text-[14px] font-semibold text-[var(--fs-danger)]">
              {error}
            </p>
          ) : null}

          {isDriver ? (
            <div className="space-y-2 px-3.5 pb-3">
              {!sharing && otherTabSharing ? (
                <button
                  type="button"
                  onClick={requestStopFromOtherTab}
                  className="tap flex h-11 w-full items-center justify-center rounded-2xl border border-[var(--fs-danger-alert-border-strong)] bg-[var(--fs-danger-alert-bg-faint)] px-4 text-[15px] font-bold text-[var(--fs-danger)] transition active:scale-[0.985]"
                >
                  إيقاف مشاركة الموقع
                </button>
              ) : null}
              {!sharing && !otherTabSharing && !consentShown ? (
                <button
                  type="button"
                  onClick={() => setConsentShown(true)}
                  className="tap flex h-11 w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
                >
                  ابدأ مشاركة الموقع
                </button>
              ) : null}
              {!sharing && !otherTabSharing && consentShown ? (
                <div className="rounded-[20px] border border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)] bg-[var(--fs-orange-soft)] p-4">
                  <p className="text-[14px] font-semibold leading-6">
                    موقعك المباشر هيظهر للأعضاء المؤكدين في الرحلة دي بس طول ما المشاركة
                    شغالة، عشان الأمان، وتقدر تقفلها في أي وقت. مفيش لينك
                    خارجي، ومش بنسجل خط سيرك — ولحساب الوقت والمسافة بنبعت
                    موقع مقرّب (في حدود ١٠٠ متر) لخدمة خرايط خارجية، مش
                    موقعك الدقيق. لما تقفل المشاركة بنمسح موقعك من السيرفر،
                    ولو المسح فشل هنقولك تحاول تاني؛ ولو قفلت التطبيق فجأة،
                    آخر موقع بيختفي من عند الأعضاء خلال ١٥ دقيقة. خلي التطبيق
                    مفتوح قدامك أثناء الرحلة عشان موقعك يفضل يتبعت.
                  </p>
                  <div className="mt-3 flex gap-3">
                    <button
                      type="button"
                      onClick={() => void startSharing()}
                      className="tap flex h-11 flex-1 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
                    >
                      موافق، ابدأ المشاركة
                    </button>
                    <button
                      type="button"
                      onClick={() => setConsentShown(false)}
                      className="tap flex h-11 items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-5 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              ) : null}
              {sharing ? (
                <>
                  <div className="flex gap-3">
                    {NEXT_STATE[driverState] ? (
                      <button
                        type="button"
                        onClick={advanceState}
                        className="tap flex h-11 flex-1 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
                      >
                        {NEXT_STATE[driverState]?.label}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void stopSharing(true)}
                      className="tap flex h-11 flex-1 items-center justify-center rounded-2xl border border-[var(--fs-danger-alert-border-strong)] bg-[var(--fs-danger-alert-bg-faint)] px-4 text-[15px] font-bold text-[var(--fs-danger)] transition active:scale-[0.985]"
                    >
                      إيقاف مشاركة الموقع
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
      </div>
    </section>
  );
}

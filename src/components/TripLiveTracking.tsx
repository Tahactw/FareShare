'use client';

// Uber-style live tracking card for DRIVER trips only (Taha 2026-12-15:
// «زي أوبر» + «التراكينج ده بس لو هو راكب مع سواق»). Rendered inside the
// trip lobby under the group header. The driver starts/stops sharing;
// trip members watch the car move. Privacy: members only (RLS on
// trip_live_positions), no public link, no history — stop deletes the row.
// Design reviewed with Gemini 2026-12-15 (collapsed card, expandable map,
// plain Egyptian labels, dark tiles, stale honesty).

import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getDb } from '@/lib/backend';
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
  isPreview: boolean;
}

const NEXT_STATE: Partial<Record<TrackingState, { state: TrackingState; label: string }>> = {
  en_route: { state: 'at_meetup', label: 'وصلت نقطة التجمع' },
  at_meetup: { state: 'started', label: 'ابدأ المشوار' },
  started: { state: 'arrived', label: 'وصلنا بالسلامة' },
};

function carIconHtml(heading: number | null): string {
  const rotation = heading !== null && Number.isFinite(heading) ? heading : 0;
  return `<div style="width:38px;height:38px;border-radius:9999px;background:#FF9605;border:2px solid #F2F6F7;box-shadow:0 0 0 8px rgba(255,150,5,.22),0 4px 14px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;transform:rotate(${rotation}deg)">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.5 19 20l-7-4.2L5 20 12 2.5Z" fill="#171717"/></svg>
  </div>`;
}

export default function TripLiveTracking({
  tripId,
  currentUserId,
  creatorId,
  creatorName,
  vehicleId,
  destinationLabel,
  destinationPoint,
  isPreview,
}: Props) {
  const isDriver = !isPreview && currentUserId !== '' && currentUserId === creatorId;
  const destination = parseDestinationPoint(destinationPoint);

  const [position, setPosition] = useState<LivePosition | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [consentShown, setConsentShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastSentRef = useRef<{ at: number; point: LatLng } | null>(null);
  const stateRef = useRef<TrackingState>('en_route');
  const routeFromRef = useRef<LatLng | null>(null);
  const followRef = useRef(true);
  followRef.current = follow;

  const live = position !== null;
  const ageMs = position ? now - new Date(position.updated_at).getTime() : 0;
  const stale = live && ageMs > 20_000;

  // Clock for stale/age labels.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  // Vehicle card (make/model/color/plate) — best effort, RLS decides.
  useEffect(() => {
    if (isPreview || !vehicleId) return;
    const db = getDb();
    if (!db) return;
    let cancelled = false;
    void db
      .from('vehicles')
      .select('make,model,color,plate_number')
      .eq('id', vehicleId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const row = data as Record<string, unknown>;
        const parts = [row.color, row.make, row.model]
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter(Boolean)
          .join(' ');
        const plate = typeof row.plate_number === 'string' ? row.plate_number : '';
        setVehicleLabel([parts, plate].filter(Boolean).join(' • ') || null);
      });
    return () => {
      cancelled = true;
    };
  }, [isPreview, vehicleId]);

  const applyRow = useCallback((row: LivePosition | null) => {
    setPosition(row);
    if (row) {
      stateRef.current = row.state;
      setExpanded((was) => was || true);
    }
  }, []);

  // Initial fetch + Realtime subscription + polling fallback (members).
  useEffect(() => {
    if (isPreview) return;
    const db = getDb();
    if (!db || !tripId) return;
    let cancelled = false;

    const fetchOnce = async () => {
      const { data } = await db
        .from('trip_live_positions')
        .select('*')
        .eq('trip_id', tripId)
        .maybeSingle();
      if (!cancelled) applyRow((data as LivePosition | null) ?? null);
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
    const poll = window.setInterval(() => void fetchOnce(), 8_000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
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

  // Route + ETA refresh when the car has moved enough.
  useEffect(() => {
    if (!position || !destination) return;
    const from = { lat: position.lat, lng: position.lng };
    if (
      routeFromRef.current &&
      haversineMeters(routeFromRef.current, from) < 300 &&
      route
    ) {
      return;
    }
    routeFromRef.current = from;
    let cancelled = false;
    void fetchRoute(from, destination).then((estimate) => {
      if (!cancelled) setRoute(estimate);
    });
    return () => {
      cancelled = true;
    };
  }, [destination, position, route]);

  // Map lifecycle: create once expanded + live, tear down on collapse.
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
          'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
          {
            attribution: '&copy; OpenStreetMap &copy; CARTO',
            maxZoom: 19,
          },
        ).addTo(map);
        L.control.zoom({ position: 'bottomleft' }).addTo(map);
        mapRef.current = map;
        const center = displayedRef.current ??
          (position ? { lat: position.lat, lng: position.lng } : null);
        if (center) map.setView([center.lat, center.lng], 15);
        if (destination && !destMarkerRef.current) {
          destMarkerRef.current = L.marker([destination.lat, destination.lng], {
            icon: L.divIcon({
              className: '',
              html: '<div style="width:16px;height:16px;border-radius:4px;background:#F2F6F7;border:3px solid #FF9605;box-shadow:0 2px 8px rgba(0,0,0,.5)"></div>',
              iconSize: [16, 16],
              iconAnchor: [8, 8],
            }),
          })
            .addTo(map)
            .bindTooltip(destinationLabel, { direction: 'top' });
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
        dashArray: route.approximate ? '6 8' : undefined,
      });
    } else {
      routeLineRef.current = L.polyline(latLngs, {
        color: '#FF9605',
        weight: 4,
        opacity: 0.9,
        dashArray: route.approximate ? '6 8' : undefined,
      }).addTo(map);
    }
  }, [expanded, route]);

  const upsertPosition = useCallback(
    async (coords: GeolocationCoordinates, state: TrackingState) => {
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
      if (upsertError) {
        setError('موقعك مش بيتبعت دلوقتي — اتأكد من النت وحاول تاني.');
      } else {
        setError(null);
      }
    },
    [currentUserId, tripId],
  );

  const stopSharing = useCallback(
    async (deleteRow: boolean) => {
      if (watchIdRef.current !== null) {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      try {
        await wakeLockRef.current?.release();
      } catch {
        // Wake lock already released by the browser.
      }
      wakeLockRef.current = null;
      sharingRef.current = false;
      setSharing(false);
      if (deleteRow && !isPreview) {
        const db = getDb();
        await db?.from('trip_live_positions').delete().eq('trip_id', tripId);
        applyRow(null);
      }
    },
    [applyRow, isPreview, tripId],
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
      if (animRef.current) window.cancelAnimationFrame(animRef.current);
      void wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
      deleteOwnRow();
    };
  }, [currentUserId, isPreview, tripId]);

  const startSharing = useCallback(() => {
    setError(null);
    if (!('geolocation' in navigator)) {
      setError('جهازك مش بيدعم تحديد الموقع من المتصفح.');
      return;
    }
    stateRef.current = 'en_route';
    sharingRef.current = true;
    setSharing(true);
    setExpanded(true);
    // Keep the screen awake while sharing where supported (PWA honesty:
    // background tracking is not promised anywhere in the copy).
    const wakeLock = (
      navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      }
    ).wakeLock;
    wakeLock
      ?.request('screen')
      .then((lock) => {
        wakeLockRef.current = lock;
      })
      .catch(() => undefined);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (geoPosition) => {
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
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setError('لازم تسمح بتحديد الموقع (GPS) من إعدادات المتصفح عشان تشارك مكانك.');
          void stopSharing(true);
        } else {
          setError('مش قادرين نحدد موقعك دلوقتي — اتأكد إن الـ GPS شغال.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
  }, [stopSharing, upsertPosition]);

  const advanceState = useCallback(() => {
    const next = NEXT_STATE[stateRef.current];
    if (!next) return;
    stateRef.current = next.state;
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
      window.setTimeout(() => void stopSharing(true), 4_000);
    }
  }, [position, stopSharing, upsertPosition]);

  const statusLabel = live
    ? TRACKING_STATE_LABELS[position.state]
    : 'المشاركة مش شغالة دلوقتي';
  const etaPill =
    live && route && position.state !== 'arrived'
      ? `${formatEta(route.durationSeconds)} • ${formatDistance(route.distanceMeters)}${route.approximate ? ' تقريبي' : ''}`
      : null;

  return (
    <section
      aria-label="تتبع الرحلة المباشر"
      className="mt-3 shrink-0 overflow-hidden rounded-3xl border border-[var(--fs-border)] bg-[var(--fs-surface)] shadow-lg shadow-black/20"
    >
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="tap flex w-full items-center gap-3 px-4 py-3 text-start"
      >
        <span
          aria-hidden="true"
          className={`relative h-3 w-3 shrink-0 rounded-full ring-4 ring-[rgba(255,150,5,0.18)] ${
            live && !stale
              ? 'animate-pulse bg-[#FF9605]'
              : live
                ? 'bg-[#9BAEB3]'
                : 'bg-[#4C6971]'
          }`}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-black">
            {live
              ? `🔴 مباشر • ${statusLabel}`
              : isDriver
                ? 'شارك موقعك مع الركاب'
                : 'السواق لسه مبدأش مشاركة الموقع'}
          </span>
          <span className="block truncate text-xs font-bold text-[#9BAEB3]">
            {live
              ? stale
                ? `آخر موقع ${formatAge(ageMs)} — يمكن الشبكة ضعيفة أو السواق قفل التطبيق`
                : `آخر تحديث ${formatAge(ageMs)} • أعضاء الرحلة بس اللي شايفين`
              : 'تتبع مباشر للأمان — أعضاء الرحلة بس، من غير تسجيل خط سير'}
          </span>
        </span>
        {etaPill ? (
          <span className="shrink-0 rounded-full bg-[#FF9605] px-3 py-1.5 text-[12px] font-black text-[#171717] shadow-md shadow-[#FF9605]/30">
            {etaPill}
          </span>
        ) : null}
        <span className="shrink-0 text-xs font-black text-[#FFB03A]">
          {expanded ? 'اقفل الخريطة' : 'افتح الخريطة'}
        </span>
      </button>

      {expanded ? (
        <div className="border-t border-[var(--fs-border)]">
          {live ? (
            <div className="relative">
              <div
                ref={mapHostRef}
                dir="ltr"
                className="h-[260px] w-full"
                aria-label={`خريطة موقع السواق المباشر في الطريق إلى ${destinationLabel}`}
              />
              {etaPill ? (
                <span className="absolute start-3 top-3 z-[500] rounded-full bg-[#FF9605] px-3.5 py-2 text-[13px] font-black text-[#171717] shadow-xl">
                  {etaPill}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => setFollow((value) => !value)}
                aria-pressed={follow}
                className={`tap absolute bottom-3 end-3 z-[500] rounded-full px-3 py-1.5 text-xs font-black shadow-lg ${
                  follow
                    ? 'bg-[#FF9605] text-[#171717]'
                    : 'bg-[var(--fs-surface)] text-[#F2F6F7]'
                }`}
              >
                {follow ? 'بيتابع العربية' : 'تابع العربية'}
              </button>
            </div>
          ) : (
            <div className="px-5 py-6 text-center">
              <p className="text-[28px] leading-none" aria-hidden="true">🗺️</p>
              <p className="mx-auto mt-3 max-w-[320px] text-sm font-bold leading-7 text-[#9BAEB3]">
                {isDriver
                  ? 'لما تبدأ المشاركة، الركاب هيشوفوا عربيتك بتتحرك على الخريطة لحد ما توصلهم — زي أوبر بالظبط.'
                  : 'أول ما السواق يبدأ مشاركة موقعه، هتشوف عربيته بتتحرك هنا على الخريطة لحد ما يوصلك.'}
              </p>
              <p className="mt-2 text-[12px] font-bold text-[#7E939A]">
                أعضاء الرحلة بس اللي شايفين — مفيش لينك خارجي ولا تسجيل لخط السير
              </p>
            </div>
          )}

          {/* Driver/car card pinned under the map (Uber pattern). */}
          <div className="flex items-center gap-3 px-4 py-3">
            <div
              aria-hidden="true"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FF9605] text-base font-black text-[#171717]"
            >
              {creatorName.trim().charAt(0) || 'س'}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-black">
                {creatorName || 'السواق'}{' '}
                <span className="fs-trust-chip fs-trust-chip-verified ms-1 align-middle">
                  ✓ سواق موثّق
                </span>
              </p>
              <p className="truncate text-xs font-bold text-[#9BAEB3]">
                {vehicleLabel ?? `رايح ${destinationLabel}`}
              </p>
            </div>
            {etaPill ? (
              <span className="shrink-0 text-xs font-black text-[#FFB03A]">{etaPill}</span>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="mx-4 mb-3 rounded-xl bg-[rgba(248,113,113,0.1)] px-3 py-2 text-center text-sm font-semibold text-[#FCA5A5]">
              {error}
            </p>
          ) : null}

          {isDriver ? (
            <div className="space-y-2 px-4 pb-4">
              {!sharing && !consentShown ? (
                <button
                  type="button"
                  onClick={() => setConsentShown(true)}
                  className="tap w-full rounded-2xl bg-[#FF9605] px-4 py-3.5 text-[15px] font-black text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00]"
                >
                  ابدأ مشاركة الموقع
                </button>
              ) : null}
              {!sharing && consentShown ? (
                <div className="rounded-2xl border border-[rgba(255,150,5,0.4)] bg-[rgba(255,150,5,0.08)] p-3">
                  <p className="text-sm font-bold leading-6">
                    موقعك المباشر هيظهر لأعضاء الرحلة دي بس طول المشوار، عشان
                    الأمان. مفيش لينك خارجي، ومش بنسجل خط سيرك — أول ما تقفل
                    المشاركة موقعك بيتمسح. خلي التطبيق مفتوح قدامك أثناء
                    الرحلة عشان موقعك يفضل يتبعت.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={startSharing}
                      className="tap flex-1 rounded-2xl bg-[#FF9605] px-4 py-2.5 font-black text-[#171717]"
                    >
                      موافق، ابدأ المشاركة
                    </button>
                    <button
                      type="button"
                      onClick={() => setConsentShown(false)}
                      className="tap rounded-2xl border border-[var(--fs-border)] px-4 py-2.5 font-black text-[#9BAEB3]"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              ) : null}
              {sharing ? (
                <>
                  <p className="text-center text-xs font-bold text-[#9BAEB3]">
                    خلي التطبيق مفتوح قدامك أثناء الرحلة عشان موقعك يفضل يتبعت
                    للركاب.
                  </p>
                  <div className="flex gap-2">
                    {NEXT_STATE[stateRef.current] ? (
                      <button
                        type="button"
                        onClick={advanceState}
                        className="tap flex-1 rounded-2xl bg-[#FF9605] px-4 py-3.5 text-[15px] font-black text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00]"
                      >
                        {NEXT_STATE[stateRef.current]?.label}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void stopSharing(true)}
                      className="tap flex-1 rounded-2xl border border-[rgba(248,113,113,0.5)] bg-[rgba(248,113,113,0.1)] px-4 py-3 font-black text-[#FCA5A5]"
                    >
                      إيقاف المشاركة
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

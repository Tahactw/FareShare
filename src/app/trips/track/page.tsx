"use client";

// Public trip-sharing page (issue #951): whoever a rider trusts opens
// /trips/track/?t=<token> and sees the live trip — status, driver
// first name + car, and the fresh live location while the trip runs.
// The token is a temporary, revocable share link: expired, revoked,
// unknown, or finished-trip tokens all land on the same clean
// "link expired" state with zero trip data (get_shared_trip returns
// no rows, with no distinction an attacker could probe).
import { useCallback, useEffect, useRef, useState } from "react";
import { Car, MapPin, Navigation, ShieldCheck } from "lucide-react";
import { getDb } from "@/lib/backend";
import { usePolling } from "@/lib/usePolling";
import { liveFreshness } from "@/lib/live-freshness";

type SharedTrip = {
  status: string;
  destination_label: string;
  meetup_name: string | null;
  departure_window_start: string;
  departure_window_end: string;
  driver_first_name: string | null;
  vehicle_label: string | null;
  live_lat: number | null;
  live_lng: number | null;
  live_state: string | null;
  live_updated_at: string | null;
  expires_at: string;
};

type LoadState = "loading" | "ready" | "expired" | "error";

const STATUS_LABELS: Record<string, string> = {
  matching: "الرحلة بتتجهّز",
  locked: "الحجز قفل والرحلة قربت",
  boarding: "التجمع بدأ",
  in_progress: "الرحلة جارية دلوقتي",
};

const LIVE_STATE_LABELS: Record<string, string> = {
  en_route: "في الطريق لنقطة التجمع",
  at_meetup: "وصل نقطة التجمع",
  started: "المشوار بدأ",
  arrived: "وصل بالسلامة",
};

export default function SharedTripPage() {
  const [state, setState] = useState<LoadState>("loading");
  const [trip, setTrip] = useState<SharedTrip | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const tokenRef = useRef<string>("");
  // Latest-started load wins: a delayed response that read the trip
  // before the owner revoked the link must never land after a newer
  // load already saw the revocation and resurrect driver/live-location
  // data on this public page until the next poll.
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const token = tokenRef.current;
    if (!/^[0-9a-f]{48}$/.test(token)) {
      setState("expired");
      return;
    }
    const db = getDb();
    if (!db) {
      setState("error");
      return false;
    }
    const { data, error } = await db.rpc("get_shared_trip", {
      p_token: token,
    });
    if (seq !== loadSeqRef.current) return true;
    if (error) {
      // A network blip must not blank a live trip already on screen.
      setState((prev) => (prev === "ready" ? "ready" : "error"));
      return false;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      setTrip(null);
      setState("expired");
      return;
    }
    setTrip(row as SharedTrip);
    setState("ready");
    return true;
  }, []);

  // Shared poller (#939): 15s healthy cadence, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume online.
  const { trigger } = usePolling(load, { intervalMs: 15_000 });

  useEffect(() => {
    // Only overwrite the captured token when the URL actually carries
    // one: after the scrub below, an effect re-run (StrictMode remount
    // or a trigger identity change) re-reads a token-free URL and must
    // not wipe the in-memory token it already holds.
    const urlToken = new URLSearchParams(window.location.search).get("t");
    if (urlToken) tokenRef.current = urlToken;
    // Scrub the share token from the address bar / history entry as
    // soon as it is captured in memory (#1416): the token must not
    // sit in synced history or autocomplete on a shared device. It
    // stays in-memory only — never parked in web storage — so a
    // manual reload lands on the clean expired state and the
    // original link in the sender's chat still works. Preserve
    // window.history.state so the App Router's own history entry
    // (scroll/router state) survives the rewrite.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("t")) {
        url.searchParams.delete("t");
        window.history.replaceState(
          window.history.state,
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
    } catch {
      // Best-effort: a sandboxed frame may refuse replaceState;
      // polling with the captured token must still proceed.
    }
    trigger();
  }, [trigger]);

  // Relative freshness ticks locally between polls (#1253): the label
  // ages every second with zero network requests, so a GPS feed that
  // stopped while polling still succeeds visibly goes stale instead
  // of looking live forever.
  const hasLiveTimestamp = trip?.live_updated_at != null;
  useEffect(() => {
    if (!hasLiveTimestamp) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [hasLiveTimestamp]);

  const departureLabel = trip
    ? new Intl.DateTimeFormat("ar-EG", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Africa/Cairo",
      }).format(new Date(trip.departure_window_start))
    : null;
  const liveClockLabel =
    trip?.live_updated_at != null
      ? new Intl.DateTimeFormat("ar-EG", {
          hour: "numeric",
          minute: "2-digit",
          timeZone: "Africa/Cairo",
        }).format(new Date(trip.live_updated_at))
      : null;
  const freshness = liveFreshness(trip?.live_updated_at, nowMs);
  const isStale = freshness.state === "stale";

  return (
    <main
      dir="rtl"
      aria-labelledby="shared-trip-heading"
      className="min-h-full bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]"
    >
      <div className="mx-auto w-full max-w-[430px] space-y-4 px-4 pb-28 pt-6">
        <header>
          <p className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">
            فير شير
          </p>
          <h1
            id="shared-trip-heading"
            className="mt-1 text-[26px] font-bold leading-[1.35] tracking-tight"
          >
            متابعة الرحلة
          </h1>
        </header>

        {state === "loading" && (
          // Same two-card stack as the route skeleton (#1391) so
          // route skeleton -> internal loading -> content holds
          // one shape (the header above is already the real one).
          <div role="status" aria-live="polite" aria-busy="true" aria-label="بنجهّز متابعة الرحلة…">
            <div aria-hidden="true" className="space-y-4">
              <div className="fs-card rounded-[20px] p-5">
                <div className="fs-skeleton h-7 w-28 !rounded-full" />
                <div className="fs-skeleton mt-3 h-7 w-3/4" />
                <div className="fs-skeleton mt-1 h-5 w-2/3" />
                <div className="fs-skeleton mt-3 h-12 w-full !rounded-2xl" />
              </div>
              <div className="fs-card rounded-[20px] p-5">
                <div className="fs-skeleton h-6 w-36" />
                <div className="fs-skeleton mt-2 h-5 w-full" />
                <div className="fs-skeleton mt-1 h-5 w-1/2" />
                <div className="fs-skeleton mt-3 h-[52px] w-full !rounded-2xl" />
              </div>
            </div>
          </div>
        )}

        {state === "expired" && (
          <section className="fs-card rounded-[20px] p-6 text-center">
            <ShieldCheck
              className="mx-auto h-10 w-10 text-[var(--fs-accent-text)]"
              strokeWidth={2}
              aria-hidden="true"
            />
            <h2 className="mt-3 text-[20px] font-bold leading-[1.35]">
              اللينك ده خلص
            </h2>
            <p className="mx-auto mt-2 max-w-md text-[14px] leading-6 text-[var(--fs-text-muted)]">
              لينك متابعة الرحلة بيقفل لوحده لما الرحلة تخلص أو لما
              صاحبها يلغيه، فمفيش بيانات رحلة تظهر هنا. لو عايز تطمن،
              كلم صاحب الرحلة نفسه.
            </p>
          </section>
        )}

        {state === "error" && (
          <section className="fs-card rounded-[20px] p-6 text-center">
            <h2 className="text-[20px] font-bold leading-[1.35]">
              مفيش اتصال دلوقتي
            </h2>
            <p className="mx-auto mt-2 max-w-md text-[14px] leading-6 text-[var(--fs-text-muted)]">
              مقدرناش نحمّل الرحلة. اتأكد من النت وجرّب تاني.
            </p>
            <button
              type="button"
              onClick={() => trigger()}
              className="tap mt-5 flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              حاول تاني
            </button>
          </section>
        )}

        {state === "ready" && trip && (
          <>
            <section className="fs-card rounded-[20px] p-5">
              <p
                role="status"
                className="inline-flex items-center gap-2 rounded-full bg-[var(--fs-surface-2)] px-3 py-1 text-[13px] font-extrabold text-[var(--fs-accent-text)]"
              >
                <span className="h-2 w-2 rounded-full bg-[var(--fs-accent-text)]" aria-hidden="true" />
                {STATUS_LABELS[trip.status] ?? "الرحلة جارية"}
              </p>
              <h2 className="mt-3 flex items-start gap-2 text-[20px] font-bold leading-[1.4]">
                <MapPin className="mt-1 h-5 w-5 shrink-0 text-[var(--fs-brand-text)]" strokeWidth={2.4} aria-hidden="true" />
                رايحة {trip.destination_label}
              </h2>
              <p className="mt-1 text-[14px] leading-6 text-[var(--fs-text-muted)]">
                {trip.meetup_name ? `نقطة التجمع: ${trip.meetup_name} · ` : ""}
                التحرك {departureLabel}
              </p>
              {(trip.driver_first_name || trip.vehicle_label) && (
                <p className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--fs-surface-2)] px-4 py-3 text-[14px] font-bold leading-6">
                  <Car className="h-5 w-5 shrink-0 text-[var(--fs-brand-text)]" strokeWidth={2.4} aria-hidden="true" />
                  {trip.driver_first_name
                    ? `السواق: ${trip.driver_first_name}`
                    : "رحلة بسواق"}
                  {trip.vehicle_label ? ` · ${trip.vehicle_label}` : ""}
                </p>
              )}
            </section>

            <section className="fs-card rounded-[20px] p-5">
              <h2 className="flex items-center gap-2 text-[17px] font-bold leading-snug">
                <Navigation className="h-5 w-5 text-[var(--fs-brand-text)]" strokeWidth={2.4} aria-hidden="true" />
                الموقع المباشر
              </h2>
              {trip.live_lat != null && trip.live_lng != null ? (
                <>
                  <p className="mt-2 text-[14px] leading-6 text-[var(--fs-text-muted)]">
                    {isStale
                      ? "الموقع ممكن يكون قديم — ده آخر مكان معروف للسواق، مش مكانه دلوقتي."
                      : trip.live_state
                        ? (LIVE_STATE_LABELS[trip.live_state] ??
                          "الموقع بيتحدّث")
                        : "الموقع بيتحدّث"}
                  </p>
                  {freshness.label ? (
                    <p
                      className={`mt-1 flex items-center gap-2 text-[13px] font-bold leading-6 tabular-nums ${
                        isStale
                          ? "text-[var(--fs-amber-text)]"
                          : "text-[var(--fs-accent-text)]"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isStale
                            ? "bg-[var(--fs-amber-text)]"
                            : "bg-[var(--fs-accent-text)]"
                        }`}
                      />
                      {freshness.label}
                      {liveClockLabel ? ` (${liveClockLabel})` : ""}
                    </p>
                  ) : null}
                  <a
                    href={`https://maps.google.com/?q=${trip.live_lat},${trip.live_lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className={
                      isStale
                        ? "tap mt-3 flex h-[52px] w-full items-center justify-center rounded-2xl bg-[var(--fs-surface-2)] px-4 text-[15px] font-bold text-[var(--fs-text-muted)] transition active:scale-[0.985]"
                        : "tap mt-3 flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
                    }
                  >
                    {isStale
                      ? "افتح آخر مكان معروف على الخريطة"
                      : "افتح الموقع على الخريطة"}
                  </a>
                </>
              ) : (
                <p className="mt-2 text-[14px] leading-6 text-[var(--fs-text-muted)]">
                  الموقع المباشر هيظهر هنا أول ما الرحلة تتحرك. الصفحة
                  بتتحدّث لوحدها، واللينك هيقفل أول ما الرحلة تخلص.
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}

"use client";

// PWA update flow (issue #947): when a new service worker is
// waiting, show a clear Arabic notice with an update button.
// Nothing reloads on its own — least of all mid-trip: the notice
// is suppressed on trip routes and only the button tap activates
// the waiting worker (SKIP_WAITING) and reloads once it controls
// the page. Dismissing hides it for this session.

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

// Dismissal is session-scoped (see header): persisted so a full reload
// in the same session (manual refresh, chunk-error auto-reload) does
// not nag again after «بعدين». No PII — a bare flag, gone with the tab.
const DISMISSED_KEY = "fs-pwa-update-dismissed";

export default function PwaUpdateNotice() {
  const pathname = usePathname();
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  // Read at first render (this component is ssr:false): a dismissal
  // from earlier in the session applies before any worker detection,
  // and the render guard combines waiting + dismissed so a worker
  // found later cannot override it. Blocked storage falls back to
  // in-memory state only.
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.sessionStorage.getItem(DISMISSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let registration: ServiceWorkerRegistration | null = null;
    let disposed = false;

    const watch = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        setWaiting(reg.waiting);
      }
      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (
            installing.state === "installed" &&
            navigator.serviceWorker.controller
          ) {
            setWaiting(installing);
          }
        });
      });
    };

    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        if (disposed) return;
        registration = reg;
        watch(reg);
      })
      .catch(() => {
        // No service worker, no update notice; site is unaffected.
      });

    // Long-lived sessions (installed PWA left open) check for a new
    // version hourly and whenever the app returns to the foreground.
    const check = () => {
      if (document.visibilityState === "visible") {
        void registration?.update().catch(() => {});
      }
    };
    const timer = window.setInterval(check, 60 * 60 * 1000);
    document.addEventListener("visibilitychange", check);

    const onControllerChange = () => {
      if (reloadingRef.current) window.location.reload();
    };
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange,
    );
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange,
      );
    };
  }, []);

  if (!waiting || dismissed) return null;
  // Never interrupt a trip: every trip route sees the notice only
  // after leaving it — lobby/meetup/summary, the bare /trips/<id>
  // redirect, and /trips/track (family live tracking, where the
  // banner would overlay the live position and a tap would reload
  // it). /trips/mine is the trip list, not mid-trip, so it stays
  // eligible. There is no /trips index route and no sub-route under
  // mine; pathname never carries a query or hash.
  if (/^\/trips\/(?!mine\/?$)/.test(pathname)) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-24 z-[80] mx-auto flex max-w-[430px] items-center gap-3 rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] p-4 shadow-[var(--fs-shadow-card)]"
    >
      <p className="flex-1 text-[14px] font-semibold leading-relaxed text-[var(--fs-text)]">
        فيه تحديث جديد لفير شير جاهز. حدّث عشان توصلك آخر نسخة.
      </p>
      <button
        type="button"
        onClick={() => {
          reloadingRef.current = true;
          waiting.postMessage({ type: "SKIP_WAITING" });
        }}
        className="tap flex min-h-[44px] shrink-0 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[14px] font-bold text-[var(--fs-on-brand)] transition active:scale-[0.97]"
      >
        حدّث دلوقتي
      </button>
      <button
        type="button"
        onClick={() => {
          setDismissed(true);
          try {
            window.sessionStorage.setItem(DISMISSED_KEY, "1");
          } catch {
            // Best-effort; dismissal still holds until reload.
          }
        }}
        aria-label="إخفاء إشعار التحديث"
        className="tap flex min-h-[44px] shrink-0 items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] px-3 text-[14px] font-bold text-[var(--fs-text-muted)] transition active:scale-[0.97]"
      >
        بعدين
      </button>
    </div>
  );
}

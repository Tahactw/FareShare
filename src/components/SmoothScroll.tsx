"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type Lenis from "lenis";
import {
  sanitizeStoredPositions,
  scrollRouteKey,
} from "@/lib/scroll-positions";

/**
 * Buttery smooth scrolling (Lenis — the scroll-experience skill's pick for
 * "smooth scroll only"). Desktop wheel scrolling is smoothed; touch keeps
 * the phone's native momentum (Lenis default), and the whole thing is
 * skipped for reduced-motion users. The app shell scrolls inside
 * #app-scroll (the window never scrolls, so the bottom bar cannot jump),
 * so Lenis wraps that container; it re-inits on navigation because the
 * template remounts the content node.
 *
 * This component also owns scroll-position management for #app-scroll
 * (issue #813): Next.js scroll restoration targets the window, which
 * never scrolls here, so without this a forward navigation could land
 * mid-page at the previous route's offset and back navigation lost the
 * list position. Forward navigation to a new route resets the scroller
 * to the top; back/forward (pop) navigation restores the offset saved
 * for that route, waiting until the (possibly async) content is tall
 * enough. Restoration is always instant — through Lenis with
 * `immediate: true` when it is active, so its internal target cannot
 * lerp back to a stale offset, and by setting scrollTop directly
 * otherwise (including reduced-motion, where Lenis never runs).
 * Only the vertical offset is ever read or written, so there is no
 * horizontal drift in RTL, and the bottom nav sits outside the
 * scroller, so it never moves.
 */

const STORAGE_KEY = "fs-scroll-positions";
const MAX_SAVED_ROUTES = 50;
const RESTORE_DEADLINE_MS = 1500;

function loadPositions(): Map<string, number> {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    // Legacy keys were pathname + full query, so a family-share
    // token (/trips/track/?t=…) or intent/trip ID could be sitting
    // in storage right now. Sanitize on load and rewrite
    // immediately — waiting for the next scroll persist would leave
    // the secret key in place for a reader who never scrolls.
    const { positions, changed } = sanitizeStoredPositions(parsed);
    if (changed) {
      try {
        if (positions.size > 0) {
          window.sessionStorage.setItem(
            STORAGE_KEY,
            JSON.stringify(Object.fromEntries(positions)),
          );
        } else {
          window.sessionStorage.removeItem(STORAGE_KEY);
        }
      } catch {
        // Storage blocked: the in-memory map is already sanitized
        // and the next persist overwrites the legacy value.
      }
    }
    return positions;
  } catch {
    return new Map();
  }
}

export default function SmoothScroll() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Pathname + allowlisted UI pairs only: the full query can carry
  // secrets (family-share ?t= token, intent/trip IDs) and this key
  // is persisted to sessionStorage. See lib/scroll-positions.
  const routeKey = scrollRouteKey(pathname, searchParams);

  const lenisRef = useRef<Lenis | null>(null);
  const positionsRef = useRef<Map<string, number> | null>(null);
  const currentKeyRef = useRef(routeKey);
  const previousPathnameRef = useRef<string | null>(null);
  // URL the last popstate landed on; only a route change to that exact
  // URL counts as a pop (a hash-only popstate must not poison the next
  // forward navigation).
  const popUrlRef = useRef<string | null>(null);
  const restoringRef = useRef(false);
  // Target of the latest reset/restore, re-applied once the async Lenis
  // import for the new route resolves so Lenis cannot revive the old
  // offset. Cleared when the user scrolls manually.
  const pendingTargetRef = useRef<number | null>(null);
  const pendingTargetExpiryRef = useRef(0);

  // Lenis lifecycle (unchanged behaviour): one instance per pathname,
  // skipped entirely for reduced-motion users.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const wrapper = document.getElementById("app-scroll");
    const content = wrapper?.firstElementChild as HTMLElement | null;
    if (!wrapper || !content) return;

    // Lenis is dynamically imported so its code stays out of the initial
    // JS of every route; native scrolling covers the brief gap.
    let disposed = false;
    let lenis: Lenis | null = null;
    let raf = 0;
    void import("lenis")
      .then(({ default: LenisCtor }) => {
        if (disposed) return;
        lenis = new LenisCtor({
          wrapper,
          content,
          lerp: 0.11,
          wheelMultiplier: 1,
        });
        lenisRef.current = lenis;
        // Sync Lenis to wherever scroll management already put the
        // scroller for this route (top on forward nav, restored offset
        // on pop) instead of letting it animate from a stale target.
        if (
          pendingTargetRef.current !== null &&
          performance.now() < pendingTargetExpiryRef.current
        ) {
          lenis.scrollTo(pendingTargetRef.current, {
            immediate: true,
            force: true,
          });
        }
        const loop = (time: number) => {
          lenis?.raf(time);
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
      })
      .catch(() => {
        // No smooth scroll this session; native scrolling still works.
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      if (lenisRef.current === lenis) lenisRef.current = null;
      lenis?.destroy();
    };
  }, [pathname]);

  // Save the scroller offset for the current route as the user scrolls,
  // and note pop navigations before React renders the restored route.
  useEffect(() => {
    // The browser must not race us: the window never scrolls here, and
    // #app-scroll restoration is handled below.
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
    const wrapper = document.getElementById("app-scroll");
    if (!wrapper) return;
    if (!positionsRef.current) positionsRef.current = loadPositions();
    const positions = positionsRef.current;

    const persist = () => {
      try {
        window.sessionStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(Object.fromEntries(positions)),
        );
      } catch {
        // Storage full/blocked: in-memory positions still cover this
        // session's back navigation.
      }
    };

    const saveCurrent = () => {
      if (restoringRef.current) return;
      // Content still shorter than a pending restore target: scrollTop
      // is clamped, and saving it would erase the true saved offset.
      if (
        pendingTargetRef.current !== null &&
        performance.now() < pendingTargetExpiryRef.current &&
        wrapper.scrollHeight - wrapper.clientHeight <
          pendingTargetRef.current &&
        wrapper.scrollTop < pendingTargetRef.current
      ) {
        return;
      }
      positions.delete(currentKeyRef.current);
      positions.set(currentKeyRef.current, wrapper.scrollTop);
      while (positions.size > MAX_SAVED_ROUTES) {
        const oldest = positions.keys().next().value;
        if (oldest === undefined) break;
        positions.delete(oldest);
      }
      persist();
    };

    let saveRaf = 0;
    const onScroll = () => {
      if (saveRaf) return;
      saveRaf = requestAnimationFrame(() => {
        saveRaf = 0;
        saveCurrent();
      });
    };
    const onPopState = () => {
      // Content still shows the route being left, so this captures its
      // final offset even if the rAF-throttled scroll save is pending.
      // Cancel that pending save first: it would otherwise fire after
      // the route commits and write this offset under the wrong key.
      if (saveRaf) {
        cancelAnimationFrame(saveRaf);
        saveRaf = 0;
      }
      saveCurrent();
      // Same sanitized key shape as routeKey, or a pop landing on a
      // query-bearing URL (e.g. back to /trips/track/?t=…) would
      // never match and lose its saved offset.
      popUrlRef.current = scrollRouteKey(
        window.location.pathname,
        window.location.search,
      );
    };
    // #1343: sign-out / account-switch purge. Route keys no longer
    // carry trip IDs (scroll-positions normalizes them), but the
    // previous account's visited-route offsets still must not
    // survive on a shared tab. Clearing storage at the purge site
    // is not enough on soft navigations: this component stays
    // mounted and the
    // in-memory map would re-persist the old keys on the next
    // scroll/click, so the purge sites dispatch this event too.
    const onPurgeScrollPositions = () => {
      positions.clear();
      try {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // Best-effort: the in-memory map is already cleared.
      }
    };
    const onUserScrollIntent = () => {
      // The user grabbed the scroller: stop fighting them with a
      // pending restore target.
      pendingTargetRef.current = null;
      restoringRef.current = false;
    };

    wrapper.addEventListener("scroll", onScroll, { passive: true });
    wrapper.addEventListener("wheel", onUserScrollIntent, {
      passive: true,
    });
    wrapper.addEventListener("touchstart", onUserScrollIntent, {
      passive: true,
    });
    wrapper.addEventListener("pointerdown", onUserScrollIntent, {
      passive: true,
    });
    window.addEventListener("keydown", onUserScrollIntent);
    // Capture link clicks so the leaving route's offset is saved before
    // the new (possibly shorter) page can clamp scrollTop.
    document.addEventListener("click", saveCurrent, true);
    window.addEventListener("popstate", onPopState);
    window.addEventListener(
      "fareshare:purge-scroll-positions",
      onPurgeScrollPositions,
    );
    return () => {
      cancelAnimationFrame(saveRaf);
      wrapper.removeEventListener("scroll", onScroll);
      wrapper.removeEventListener("wheel", onUserScrollIntent);
      wrapper.removeEventListener("touchstart", onUserScrollIntent);
      wrapper.removeEventListener("pointerdown", onUserScrollIntent);
      window.removeEventListener("keydown", onUserScrollIntent);
      document.removeEventListener("click", saveCurrent, true);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener(
        "fareshare:purge-scroll-positions",
        onPurgeScrollPositions,
      );
    };
  }, []);

  // Apply the right offset whenever the route changes.
  useEffect(() => {
    const wrapper = document.getElementById("app-scroll");
    if (!wrapper) return;
    if (!positionsRef.current) positionsRef.current = loadPositions();
    const positions = positionsRef.current;

    const previousPathname = previousPathnameRef.current;
    previousPathnameRef.current = pathname;
    currentKeyRef.current = routeKey;

    // First mount: the browser already placed us (top, or a hash
    // target); do not fight it.
    if (previousPathname === null) return;

    const isPop = popUrlRef.current === routeKey;
    popUrlRef.current = null;

    // A hash target inside the scroller (other than the skip link's
    // #app-scroll itself) owns the position; leave it to the browser.
    const hash = window.location.hash;
    if (hash && hash !== "#app-scroll" && !isPop) {
      pendingTargetRef.current = null;
      return;
    }

    let target: number;
    if (isPop) {
      target = positions.get(routeKey) ?? 0;
    } else if (pathname !== previousPathname) {
      target = 0;
    } else {
      // Search-param-only forward change (filters/tabs syncing state
      // into the URL): keep the user's place.
      pendingTargetRef.current = null;
      return;
    }

    pendingTargetRef.current = target;
    // Lenis may finish its async import after the restore loop ends;
    // give it a short window to re-apply, then the target is stale.
    pendingTargetExpiryRef.current = performance.now() + 3000;
    restoringRef.current = true;
    const deadline = performance.now() + RESTORE_DEADLINE_MS;
    let raf = 0;
    const apply = () => {
      if (pendingTargetRef.current !== target) {
        // Superseded by a newer navigation or cancelled by the user.
        restoringRef.current = false;
        return;
      }
      if (lenisRef.current) {
        lenisRef.current.scrollTo(target, { immediate: true, force: true });
      } else {
        wrapper.scrollTop = target;
      }
      const maxScroll = wrapper.scrollHeight - wrapper.clientHeight;
      const reached =
        maxScroll >= target || Math.abs(wrapper.scrollTop - target) < 1;
      if (!reached && performance.now() < deadline) {
        // Async content has not grown tall enough yet; keep retrying
        // briefly instead of settling at the clamped offset.
        raf = requestAnimationFrame(apply);
        return;
      }
      restoringRef.current = false;
    };
    apply();
    return () => cancelAnimationFrame(raf);
  }, [pathname, routeKey]);

  return null;
}

"use client";

/**
 * Lazy entry points for the heavy data layer (perf audit 2026-12-11).
 *
 * lib/backend statically imports @supabase/supabase-js (244KB raw /
 * 63KB gz). The root layout mounts BottomNav/HeaderNav/NotificationsBell/
 * PushManager on EVERY route, so static imports from those components put
 * Supabase in the initial JS of even /privacy and /terms. Loading the
 * backend through these cached dynamic imports keeps it out of the
 * initial HTML script graph; it is fetched right after hydration when
 * the first effect/handler actually needs it. Markup, optimistic
 * sessionHint rendering and all logic are unchanged.
 *
 * This module must never statically import ./backend or ./push.
 */

let backendPromise: Promise<typeof import("./backend")> | null = null;
let pushPromise: Promise<typeof import("./push")> | null = null;

export function loadBackend(): Promise<typeof import("./backend")> {
  // Clear the cache on failure so a later retry re-attempts the import
  // instead of replaying a rejected promise forever.
  backendPromise ??= import("./backend").catch((error) => {
    backendPromise = null;
    throw error;
  });
  return backendPromise;
}

export function loadPush(): Promise<typeof import("./push")> {
  pushPromise ??= import("./push").catch((error) => {
    pushPromise = null;
    throw error;
  });
  return pushPromise;
}

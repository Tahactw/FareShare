"use client";

import { useEffect, useState } from "react";
import { getDb, getLiveSessionUserId } from "@/lib/backend";

export type UserRole =
  | "loading"
  | "guest"
  | "rider"
  | "driver_pending"
  | "driver_verified"
  | "driver_blocked";

export type RoleProfile = {
  user_id: string;
  full_name?: string | null;
  driver_status?: string | null;
  student_status?: string | null;
  campus_id?: string | null;
  role_flags?: string[] | null;
  gender?: string | null;
};

function roleFromDriverStatus(status: string | null | undefined): UserRole {
  switch (status) {
    case "verified":
      return "driver_verified";
    case "pending_review":
      return "driver_pending";
    case "rejected":
    case "suspended":
      return "driver_blocked";
    default:
      return "rider";
  }
}

/**
 * Single source of truth for role-based UI. Guests and regular students
 * must never see driver surfaces; only driver_status = 'verified'
 * unlocks them.
 *
 * SHARED STORE (Taha, 2026-12-11: «احيانا مبتطلعش الزراير الي تحت» on
 * /home signed in, greeting rendered, bottom bar missing): previously
 * every useUserRole() instance kept its OWN state and only read the
 * module cache at mount, with no auth listener anywhere in the app.
 * BottomNav mounts in the layout before the page; if ITS session check
 * hit a transient failure (Supabase getSession() triggers a network
 * token-refresh when the access token is expired, and swallows errors
 * into null) it settled on "guest", its ~7s retry chain exhausted, and
 * nothing ever re-checked — even after HomeClient's instance resolved
 * the profile and filled the cache. Result: signed-in home, no bar,
 * until a focus event or reload got lucky.
 *
 * Now: one module-level store, every instance subscribes and stays in
 * sync; one Supabase onAuthStateChange listener (INITIAL_SESSION /
 * SIGNED_IN / TOKEN_REFRESHED re-load, SIGNED_OUT clears); re-checks on
 * focus / visibility / online; and while a session hint exists but the
 * role is unresolved, retries keep going (visible tab only) instead of
 * giving up after a few seconds. A resolved signed-in role is still
 * never downgraded by a transient failure — only a confirmed sign-out
 * (auth event, or hint+token both gone) resets to guest.
 */
type Store = {
  role: UserRole;
  profile: RoleProfile | null;
  profileResolved: boolean;
  sessionHint: boolean;
};

const store: Store = {
  role: "loading",
  profile: null,
  profileResolved: false,
  sessionHint: false,
};
let cachedUserId: string | null = null;
let hintPersisted = false;
const listeners = new Set<() => void>();
let loadInFlight: Promise<boolean> | null = null;
let globalListenersStarted = false;
let retryTimer: number | null = null;

function emit() {
  listeners.forEach((fn) => fn());
}

function readHints(): { hint: boolean; token: boolean } {
  try {
    const hint = Boolean(window.localStorage.getItem("fareshare_user_id"));
    let token = false;
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        token = true;
        break;
      }
    }
    return { hint, token };
  } catch {
    return { hint: false, token: false };
  }
}

function setRole(next: UserRole) {
  // Never downgrade a resolved signed-in role on a transient failure.
  if (next === "guest" && store.role !== "loading" && store.role !== "guest") {
    return;
  }
  if (store.role !== next) {
    store.role = next;
    emit();
  }
}

function setProfile(next: RoleProfile | null) {
  if (next === null && store.profile) return;
  store.profile = next;
  emit();
}

function markProfileResolved() {
  if (!store.profileResolved) {
    store.profileResolved = true;
    emit();
  }
}

function clearToGuest() {
  cachedUserId = null;
  hintPersisted = false;
  store.profile = null;
  store.profileResolved = false;
  store.sessionHint = false;
  store.role = "guest";
  emit();
}

function scheduleRetry() {
  if (retryTimer !== null) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    if (document.visibilityState === "visible") void load();
    else scheduleRetry();
  }, 3000);
}

async function loadOnce(): Promise<boolean> {
  const db = getDb();
  const { hint, token } = readHints();
  const sessionHint = hint || token;
  if (store.sessionHint !== sessionHint) {
    store.sessionHint = sessionHint;
    emit();
  }

  const storedUserId = await getLiveSessionUserId();

  if (!db || !storedUserId) {
    if (!sessionHint) {
      // No hint and no Supabase token: confirmed guest (or signed out in
      // another tab — logout removes both). Safe to settle on guest.
      clearToGuest();
    } else if (hintPersisted && !hint && !token) {
      clearToGuest();
    } else {
      // Hint/token says a session probably exists but the live check
      // failed (transient network / token-refresh race). Keep whatever
      // we have — loading shell or resolved role — and keep retrying.
      // NEVER settle on guest here: that was the missing-bar bug.
      scheduleRetry();
    }
    return false;
  }

  try {
    window.localStorage.setItem("fareshare_user_id", storedUserId);
    hintPersisted = true;
  } catch {
    // Storage may be unavailable; the hint is best-effort only.
  }
  if (!store.sessionHint) {
    store.sessionHint = true;
    emit();
  }

  try {
    const { data, error } = await db
      .from("user_profiles")
      .select("user_id,full_name,driver_status,student_status,campus_id,role_flags,gender")
      .eq("user_id", storedUserId)
      .maybeSingle();

    if (error) {
      // PostgREST resolves fetch rejections as { error, status: 0 }.
      if (cachedUserId !== null && storedUserId !== cachedUserId) {
        // Cross-tab account switch: cached profile is another account's.
        cachedUserId = null;
        store.profile = null;
        store.profileResolved = false;
        setRole("rider");
        emit();
      } else if (store.role === "loading" || store.role === "guest") {
        setRole("rider");
      }
      scheduleRetry();
      return false;
    }

    if (!data) {
      // Signed in, onboarding unfinished: rider experience, no profile.
      cachedUserId = storedUserId;
      store.profile = null;
      markProfileResolved();
      setRole("rider");
      emit();
      return true;
    }

    cachedUserId = storedUserId;
    setProfile(data as RoleProfile);
    markProfileResolved();
    setRole(roleFromDriverStatus((data as RoleProfile).driver_status));
    return true;
  } catch {
    if (cachedUserId !== null && storedUserId !== cachedUserId) {
      cachedUserId = null;
      store.profile = null;
      store.profileResolved = false;
      setRole("rider");
      emit();
    } else if (store.role === "loading" || store.role === "guest") {
      setRole("rider");
    }
    scheduleRetry();
    return false;
  }
}

function load(): Promise<boolean> {
  if (loadInFlight) return loadInFlight;
  loadInFlight = loadOnce().finally(() => {
    loadInFlight = null;
  });
  return loadInFlight;
}

function startGlobalListeners() {
  if (globalListenersStarted) return;
  globalListenersStarted = true;

  const db = getDb();
  db?.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      try {
        window.localStorage.removeItem("fareshare_user_id");
      } catch {
        // Best-effort.
      }
      clearToGuest();
      return;
    }
    // INITIAL_SESSION, SIGNED_IN, TOKEN_REFRESHED, USER_UPDATED, …
    void load();
  });

  window.addEventListener("focus", () => void load());
  window.addEventListener("online", () => void load());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void load();
  });
  // Cross-tab sign-in/out changes the shared storage.
  window.addEventListener("storage", (e) => {
    if (
      e.key === "fareshare_user_id" ||
      (e.key && e.key.startsWith("sb-") && e.key.endsWith("-auth-token"))
    ) {
      void load();
    }
  });
}

export function useUserRole() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    startGlobalListeners();
    void load();
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return {
    role: store.role,
    profile: store.profile,
    profileResolved: store.profileResolved,
    sessionHint: store.sessionHint,
    isDriver: store.role === "driver_verified",
  };
}

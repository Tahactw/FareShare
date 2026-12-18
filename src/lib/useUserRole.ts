"use client";

import { useEffect, useState } from "react";
import { loadBackend } from "@/lib/backend-lazy";
import { nextPollDelay } from "@/lib/polling";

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
const listeners = new Set<() => void>();
let loadInFlight: Promise<boolean> | null = null;
let loadQueued = false;
let globalListenersStarted = false;
let authListenerAttached = false;
let retryTimer: number | null = null;
let retryFailures = 0; // consecutive failures, for backoff (#939)
// Pending-decision poll (pr-watch 2026-12-16): once a role resolves,
// focus/visibility/auth listeners are the only reload triggers, so a
// pending driver approved by the admin while staying on a page that
// does not itself poll the profile never gained «الاشتراك» in the nav
// until a focus change or reload. While driver_status or
// student_status is pending_review, re-load every 15s (visible tab
// only), mirroring the vehicles/profile/subscription silent refresh.
let pendingPollTimer: number | null = null;
// Bumped by clearToGuest(): an in-flight load that started before a
// sign-out must not resurrect the signed-in role/profile/hint when its
// awaits resolve after SIGNED_OUT already cleared the store.
let loadGeneration = 0;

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
  const prev = store.profile;
  if (
    prev !== null &&
    next !== null &&
    prev.user_id === next.user_id &&
    prev.full_name === next.full_name &&
    prev.driver_status === next.driver_status &&
    prev.student_status === next.student_status &&
    prev.campus_id === next.campus_id &&
    prev.gender === next.gender &&
    (prev.role_flags ?? []).join(",") === (next.role_flags ?? []).join(",")
  ) {
    // Unchanged (e.g. a pending-state poll tick): no emit, so nav
    // consumers do not re-render every 15s for nothing.
    return;
  }
  store.profile = next;
  emit();
}

function clearPendingPoll() {
  if (pendingPollTimer !== null) {
    window.clearTimeout(pendingPollTimer);
    pendingPollTimer = null;
  }
}

function profileIsPending(profile: RoleProfile | null): boolean {
  return (
    profile !== null &&
    (profile.driver_status === "pending_review" ||
      profile.student_status === "pending_review")
  );
}

/**
 * (Re)arm the single pending-decision poll from the current store
 * profile. Called after every successful profile load; a non-pending
 * profile simply leaves the timer cleared, so the poll stops itself
 * the moment the admin decision lands.
 */
function armPendingPoll() {
  clearPendingPoll();
  if (!profileIsPending(store.profile)) return;
  pendingPollTimer = window.setTimeout(() => {
    pendingPollTimer = null;
    if (document.visibilityState === "visible" && navigator.onLine) {
      void load();
    } else {
      // Hidden/offline: zero requests; the online/visibility
      // listeners reload immediately on return.
      armPendingPoll();
    }
  }, 15000);
}

function markProfileResolved() {
  if (!store.profileResolved) {
    store.profileResolved = true;
    emit();
  }
}

function clearToGuest() {
  loadGeneration += 1;
  retryFailures = 0;
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
  clearPendingPoll();
  cachedUserId = null;
  store.profile = null;
  store.profileResolved = false;
  store.sessionHint = false;
  store.role = "guest";
  emit();
}

function scheduleRetry() {
  // The unresolved/transient retry owns recovery while it is armed;
  // never stack the 15s pending poll on top of it. A successful retry
  // load re-arms the poll if the profile is still pending.
  // Shared backoff (#939): 3s base doubling per consecutive failure,
  // capped at 60s with jitter, instead of a fixed 3s hammering while
  // the network/server is down. Offline needs no timer at all: the
  // global `online` listener reloads immediately on reconnect.
  clearPendingPoll();
  if (retryTimer !== null) return;
  if (!navigator.onLine) return;
  retryFailures += 1;
  // Base 1500 × 2^failures: first retry ≈3s, then 6s, 12s, … capped.
  const delay = nextPollDelay(1500, retryFailures, 60_000);
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    if (document.visibilityState === "visible" && navigator.onLine) {
      void load();
    } else if (navigator.onLine) {
      // Hidden tab: re-arm without counting another failure.
      retryFailures -= 1;
      scheduleRetry();
    }
    // Offline: stay silent; `online` listener reloads on reconnect.
  }, delay);
}

async function loadOnce(): Promise<boolean> {
  const generation = loadGeneration;
  // Hint first, before the backend chunk loads: the optimistic shell
  // (bottom bar / header) must not wait on Supabase arriving.
  const { hint, token } = readHints();
  const sessionHint = hint || token;
  if (store.sessionHint !== sessionHint) {
    store.sessionHint = sessionHint;
    emit();
  }
  let getDb, getLiveSessionUserId, getSessionUser;
  try {
    ({ getDb, getLiveSessionUserId, getSessionUser } = await loadBackend());
  } catch {
    // Chunk failed to load (offline/flaky): same retry path as a
    // transient session failure; never settle guest on it.
    const fresh = readHints();
    if (generation === loadGeneration && (sessionHint || fresh.hint || fresh.token)) {
      scheduleRetry();
    }
    return false;
  }
  if (generation !== loadGeneration) return false;
  attachAuthListener(getDb);
  const db = getDb();

  const storedUserId = await getLiveSessionUserId();
  if (generation !== loadGeneration) return false;

  if (!db || !storedUserId) {
    if (!token && db) {
      // No Supabase auth token in storage: there is no session to
      // recover, whatever the fareshare_user_id hint says. The hint can
      // outlive the token (logout in another tab, tab closed mid-logout)
      // and trusting it alone retried every 3s forever, keeping the
      // signed-in shell up for a guest. Confirmed guest: drop the stale
      // hint. (Token present but live check failed = transient refresh
      // failure — that path still retries below; settling guest there
      // was the missing-bar bug.)
      try {
        window.localStorage.removeItem("fareshare_user_id");
      } catch {
        // Best-effort.
      }
      clearToGuest();
    } else if (!sessionHint) {
      clearToGuest();
    } else {
      scheduleRetry();
    }
    return false;
  }

  if (cachedUserId !== null && storedUserId !== cachedUserId) {
    // Account switch: the cached role/profile belong to the previous
    // account. Reset BEFORE the profile fetch so admin/driver items
    // from the old account never render for the new one.
    clearPendingPoll();
    cachedUserId = null;
    store.profile = null;
    store.profileResolved = false;
    store.role = "loading";
    emit();
  }

  try {
    window.localStorage.setItem("fareshare_user_id", storedUserId);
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

    if (generation !== loadGeneration) return false;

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
      // No pending decision exists yet, so no pending poll.
      clearPendingPoll();
      cachedUserId = storedUserId;
      store.profile = null;
      markProfileResolved();
      setRole("rider");
      emit();
      retryFailures = 0;
      return true;
    }

    // Google instant activation heal (Taha, 2026-12-11 10:34): a profile
    // backed by a Google @hu.edu.eg identity never waits for manual
    // review. Covers profiles created before the policy and Google
    // identities linked later to a pending email account. The DB guard
    // re-derives eligibility from the auth identity, so this update is a
    // no-op revert for everyone else; suspended is never healed.
    const fetchedProfile = data as RoleProfile;
    if (
      fetchedProfile.student_status === "unverified" ||
      fetchedProfile.student_status === "pending_review" ||
      fetchedProfile.student_status === "rejected"
    ) {
      try {
        const sessionUser = await getSessionUser();
        if (generation !== loadGeneration) return false;
        if (sessionUser?.id === storedUserId && sessionUser.isGoogleUniversity) {
          const { data: flipped } = await db
            .from("user_profiles")
            .update({ student_status: "verified" })
            .eq("user_id", storedUserId)
            .select("student_status");
          if (generation !== loadGeneration) return false;
          if (flipped?.[0]?.student_status === "verified") {
            fetchedProfile.student_status = "verified";
          }
        }
      } catch {
        // Best-effort heal; the gate copy stays honest if it fails.
      }
    }

    cachedUserId = storedUserId;
    setProfile(fetchedProfile);
    markProfileResolved();
    setRole(roleFromDriverStatus(fetchedProfile.driver_status));
    // Arm/stop the pending-decision poll from the fresh profile: it
    // keeps ticking while an admin decision is pending and stops
    // itself on the load where the decision lands.
    armPendingPoll();
    retryFailures = 0;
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
  if (loadInFlight) {
    // A request during an in-flight (possibly generation-aborted) load
    // must not be dropped: SIGNED_IN right after SIGNED_OUT used to
    // coalesce into the aborted load and leave the store guest.
    loadQueued = true;
    return loadInFlight;
  }
  loadInFlight = loadOnce().finally(() => {
    loadInFlight = null;
    if (loadQueued) {
      loadQueued = false;
      void load();
    }
  });
  return loadInFlight;
}

type GetDb = Awaited<ReturnType<typeof loadBackend>>["getDb"];

/**
 * Attach the Supabase auth listener exactly once, whenever the backend
 * chunk first arrives. Called from startGlobalListeners AND from every
 * successful loadOnce import, so a failed first chunk load cannot
 * permanently lose SIGNED_OUT handling (Kimi review 2026-12-11).
 */
function attachAuthListener(getDb: GetDb) {
  if (authListenerAttached) return;
  const db = getDb();
  if (!db) return;
  authListenerAttached = true;
  db.auth.onAuthStateChange((event) => {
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
}

function startGlobalListeners() {
  if (globalListenersStarted) return;
  globalListenersStarted = true;

  // Auth listener attaches once the backend chunk arrives; the window
  // listeners below register synchronously and call load() as before.
  void loadBackend()
    .then(({ getDb }) => attachAuthListener(getDb))
    .catch(() => {
      // Backend chunk unavailable; load() retries re-attempt the import
      // and attachAuthListener runs on the first success.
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

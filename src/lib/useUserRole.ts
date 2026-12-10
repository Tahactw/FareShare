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
 * Single source of truth for role-based UI (Gemini modification prompt,
 * 2026-12-09): guests and regular students must never see driver surfaces;
 * only driver_status = 'verified' unlocks them. Re-checks on window focus
 * so an admin approval lands without a re-login.
 */
// Module-level cache (Taha, 2026-12-10: «لما بروح اي صفحة وارجع للصفحة
// الرئيسية بيختفي الزراير الي تحت»): every page mounts fresh
// useUserRole instances starting at "loading", and one transient session
// failure resolved a signed-in user as "guest" — the bottom bar vanished
// until a lucky retry. The last resolved signed-in role/profile is kept
// across mounts and is never downgraded by a failed re-check; only a
// confirmed sign-out resets it — in this tab via the profile logout's
// hard navigation, in other tabs via the hint check in load() (logout()
// removes the fareshare_user_id hint from storage shared across tabs).
let cachedRole: UserRole | null = null;
let cachedProfile: RoleProfile | null = null;
// The user id the cache was last resolved for (data row or confirmed
// no-row). Lets the error path tell "same user, transient blip" (keep the
// cache, PR #96) apart from "different user, stale cache" (drop it).
let cachedUserId: string | null = null;
// True once this JS context has successfully WRITTEN the
// fareshare_user_id hint to localStorage. The hint is written on every
// successful load() and removed ONLY by logout() or by the mount retry
// chain exhausting — so hintPersisted + hint-now-absent is positive
// evidence of a confirmed sign-out. Storage-restricted contexts where
// the write throws never set this, so a transient null there can never
// wipe the cache.
let hintPersisted = false;
// True once a profile SELECT has succeeded (row or confirmed no-row) for a
// live session; lets /home distinguish "onboarding unfinished" from
// "profile not loaded yet / network error".
let cachedProfileResolved = false;

export function useUserRole() {
  const [role, setRoleState] = useState<UserRole>(cachedRole ?? "loading");
  const [profile, setProfileState] = useState<RoleProfile | null>(
    cachedProfile,
  );
  const [profileResolved, setProfileResolved] = useState(cachedProfileResolved);
  const markProfileResolved = () => {
    cachedProfileResolved = true;
    setProfileResolved(true);
  };
  const setRole = (next: UserRole) => {
    if (next !== "guest" && next !== "loading") cachedRole = next;
    setRoleState((prev) =>
      next === "guest" && cachedRole ? prev : next,
    );
  };
  const setProfile = (next: RoleProfile | null) => {
    if (next) cachedProfile = next;
    setProfileState((prev) => (next === null && cachedProfile ? prev : next));
  };

  useEffect(() => {
    let active = true;

    async function load(): Promise<boolean> {
      const db = getDb();

      // Session-strict (2026-12-10): role/shell UI must reflect the LIVE
      // session only. The old localStorage fallback resurrected a
      // signed-out admin's driver role on guest pages («أرباحي» visible
      // on /auth while signed out). Data pages keep their own stored-id
      // reads — RLS gates their data — but identity display is session-only.
      const storedUserId = await getLiveSessionUserId();

      if (!db || !storedUserId) {
        if (active) {
          // Confirmed sign-out in another tab: logout() removes the
          // fareshare_user_id hint from storage (shared across tabs) and
          // hard-navigates ONLY its own tab, so without this branch a tab
          // left open as account A would keep showing A's role/profile
          // (driver surfaces, name, /home hub) forever — the setProfile
          // / setRole guards below are no-ops against the module cache.
          // The hint is written on every successful load() and removed
          // ONLY by logout() or by the mount retry chain exhausting, so
          // hintPersisted + hint-now-absent is positive evidence the
          // session is really gone; a transient blip never removes the
          // hint, so PR #96 protection is preserved. A read that throws
          // (undefined) is not treated as absent.
          let storedHint: string | null | undefined;
          try {
            storedHint = window.localStorage.getItem("fareshare_user_id");
          } catch {
            storedHint = undefined;
          }
          if (db && !storedUserId && hintPersisted && storedHint === null) {
            cachedRole = null;
            cachedProfile = null;
            cachedProfileResolved = false;
            cachedUserId = null;
            hintPersisted = false;
            setProfileState(null);
            setRoleState("guest");
            setProfileResolved(false);
          } else {
            setProfile(null);
            setRole("guest");
          }
        }
        return false;
      }

      // Keep the optimistic-shell hint fresh for the next page load.
      try {
        window.localStorage.setItem("fareshare_user_id", storedUserId);
        hintPersisted = true;
      } catch {
        // Storage may be unavailable; the hint is best-effort only.
      }

      try {
        const { data, error } = await db
          .from("user_profiles")
          .select("user_id,full_name,driver_status,student_status,campus_id,role_flags,gender")
          .eq("user_id", storedUserId)
          .maybeSingle();

        if (!active) return true;

        if (error) {
          // Transport/HTTP failure: PostgREST resolves fetch rejections as
          // { error, data: null, status: 0 } instead of throwing, so this
          // branch — not the catch below — is where network failures land.
          // Never downgrade a resolved role on a failed re-check; fall back
          // to rider only before the first role resolves; keep retrying.
          // EXCEPTION — stale identity (cross-tab account switch): the live
          // session user differs from the user the cache was resolved for,
          // so the cached profile/role provably belong to another account.
          // Drop them (rider is fail-closed for driver surfaces and
          // self-heals on the next successful load). Same-user errors keep
          // today's behavior byte-identical.
          if (cachedUserId !== null && storedUserId !== cachedUserId) {
            cachedProfile = null;
            cachedUserId = null;
            cachedProfileResolved = false;
            setProfileState(null);
            setProfileResolved(false);
            setRole("rider");
          } else if (active && cachedRole === null) {
            setRole("rider");
          }
          return false;
        }

        if (!data) {
          // Signed in but onboarding not finished yet: rider experience.
          // Force-clear any previous account's cached profile — a confirmed
          // no-row for the live session must not resurrect it.
          cachedProfile = null;
          cachedUserId = storedUserId;
          setProfileState(null);
          markProfileResolved();
          setRole("rider");
          return true;
        }

        const loaded = data as RoleProfile;
        setProfile(loaded);
        cachedUserId = storedUserId;
        markProfileResolved();
        setRole(roleFromDriverStatus(loaded.driver_status));
        return true;
      } catch {
        if (!active) return false;
        // Never downgrade a resolved role on a failed re-check.
        // Fall back to rider only before the first role resolves; keep retrying.
        // EXCEPTION — stale identity, same as the error branch above.
        if (cachedUserId !== null && storedUserId !== cachedUserId) {
          cachedProfile = null;
          cachedUserId = null;
          cachedProfileResolved = false;
          setProfileState(null);
          setProfileResolved(false);
          setRole("rider");
        } else if (active && cachedRole === null) {
          setRole("rider");
        }
        return false;
      }
    }

    void load();

    // Session-resolution retries (Taha, 2026-12-10: «لسة برضو مش بيظهر
    // البار الي تحت» on /home, greeting without his name): getSession()
    // swallows network errors into null, so one transient mobile-network
    // failure resolved a signed-in user as "guest" — no bottom bar, no
    // name — until the next focus event. While a stored-id hint says a
    // session probably exists, keep re-checking for a few seconds before
    // settling on guest; only then drop the stale hint so a truly
    // expired session gets the clean guest app on the next load. Guests
    // with no hint get the single post-login-race re-check only.
    const hasHint = (() => {
      try {
        return Boolean(window.localStorage.getItem("fareshare_user_id"));
      } catch {
        return false;
      }
    })();
    const retryDelays = hasHint ? [800, 2000, 4000] : [1500];
    const retryTimers: number[] = [];
    let settled = false;
    const scheduleRetry = (index: number) => {
      if (index >= retryDelays.length) {
        // Remy hardening (PR #108 review): never drop the hint while this
        // context holds a resolved role — exhaustion during a transient
        // network failure would otherwise manufacture the hint-absent
        // signal load() now treats as a confirmed cross-tab sign-out,
        // clearing the cache and vanishing the bottom bar (PR #96 class).
        // A real logout removes the hint itself, so sign-out clearing is
        // unaffected.
        if (hasHint && !settled && cachedRole === null) {
          try {
            window.localStorage.removeItem("fareshare_user_id");
          } catch {
            // Best-effort cleanup only.
          }
        }
        return;
      }
      retryTimers.push(
        window.setTimeout(() => {
          void load().then((found) => {
            if (found) {
              settled = true;
              return;
            }
            scheduleRetry(index + 1);
          });
        }, retryDelays[index]),
      );
    };
    scheduleRetry(0);

    const onFocus = () => {
      void load();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      retryTimers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  return {
    role,
    profile,
    profileResolved,
    isDriver: role === "driver_verified",
  };
}

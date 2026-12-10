"use client";

import { useEffect, useState } from "react";
import { getDb, resolveSignedInUserId } from "@/lib/backend";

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
export function useUserRole() {
  const [role, setRole] = useState<UserRole>("loading");
  const [profile, setProfile] = useState<RoleProfile | null>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      const db = getDb();

      // Round 17: resolve the id from the live session first — localStorage
      // alone goes stale (account switch / cleared storage) and used to make
      // a signed-in verified driver look like a guest.
      const storedUserId = await resolveSignedInUserId();

      if (!db || !storedUserId) {
        if (active) {
          setProfile(null);
          setRole("guest");
        }
        return;
      }

      try {
        const { data, error } = await db
          .from("user_profiles")
          .select("user_id,full_name,driver_status,student_status,campus_id")
          .eq("user_id", storedUserId)
          .maybeSingle();

        if (!active) return;

        if (error || !data) {
          // Signed in but onboarding not finished yet: rider experience.
          setProfile(null);
          setRole("rider");
          return;
        }

        const loaded = data as RoleProfile;
        setProfile(loaded);
        setRole(roleFromDriverStatus(loaded.driver_status));
      } catch {
        if (active) setRole("rider");
      }
    }

    void load();

    // Post-login race guard: right after the auth redirect the session
    // cookie can settle a beat after first paint, resolving a signed-in
    // user as "guest" (an external audit caught the header showing guest
    // links on /home). One idempotent re-check shortly after mount closes
    // it; the focus re-check below covers later changes.
    const retry = window.setTimeout(() => {
      void load();
    }, 1500);

    const onFocus = () => {
      void load();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      window.clearTimeout(retry);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  return { role, profile, isDriver: role === "driver_verified" };
}

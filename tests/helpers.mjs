// FareShare integration-test helpers (credit-burn batch 2, 2026-12-11).
//
// These suites run against the LIVE Supabase project using only the
// public anon key from .env.local, exactly like a browser would. Every
// suite creates throwaway accounts (burntest-<tag>-*@hu.edu.eg) and
// throwaway rows, then cleans up after itself.
//
// Optional admin SQL (setup + hard cleanup): when the Supabase
// Management API helper is present on this machine
// (~/workspace/custom-connectors/custom.supabase/bin/supabase_mgmt.py),
// suites use it ONLY to (a) mark a throwaway profile verified so
// verified-only flows (reserve/leave/gender/one-active-trip) can be
// exercised, and (b) delete the throwaway auth users/profiles/rows at
// the end. Without it, verified-only checks are skipped and cleanup
// falls back to client-side deletes/cancels plus a printed warning
// listing the residue. No credential is read or printed by this file:
// the helper resolves its own Secure Vault surrogate.
import { readFileSync, existsSync, writeFileSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnv() {
  const env = { ...process.env };
  const path = join(repoRoot, ".env.local");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const i = line.indexOf("=");
      if (i > 0) env[line.slice(0, i).trim()] ??= line.slice(i + 1).trim();
    }
  }
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY missing (.env.local)");
  }
  return env;
}

const env = loadEnv();
export const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const PROJECT_REF = new URL(SUPABASE_URL).hostname.split(".")[0];

export const RUN_TAG =
  process.env.FARESHARE_TEST_TAG ?? Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);

// ---------- tiny check framework ----------
let passed = 0;
let failed = 0;
let skipped = 0;
const failures = [];

export function check(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`PASS  ${name}${extra ? " — " + extra : ""}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`FAIL  ${name}${extra ? " — " + extra : ""}`);
  }
}

export function skip(name, why) {
  skipped++;
  console.log(`SKIP  ${name} — ${why}`);
}

export function summary(suite) {
  console.log(`\n[${suite}] ${passed} passed, ${failed} failed, ${skipped} skipped`);
  if (failures.length) console.log(`[${suite}] failures: ${failures.join(" | ")}`);
  return failed;
}

// ---------- clients ----------
export function anonClient() {
  return createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
}

// ---------- optional admin SQL via Management API helper ----------
const MGMT_HELPER = join(
  process.env.HOME ?? "",
  "workspace/custom-connectors/custom.supabase/bin/supabase_mgmt.py",
);
export const hasAdminSql = existsSync(MGMT_HELPER);

/** Run SQL through the Management API helper. Returns parsed body rows or null. */
export function adminSql(sql) {
  if (!hasAdminSql) return null;
  const tmp = join("/tmp", `fareshare-test-${RUN_TAG}-${randomUUID()}.sql`);
  writeFileSync(tmp, sql);
  try {
    const out = execFileSync("python3", [MGMT_HELPER, "run-sql", PROJECT_REF, tmp], {
      encoding: "utf8",
      timeout: 120000,
    });
    const jsonLine = out.trim().split("\n").filter((l) => l.startsWith("{")).pop();
    const parsed = JSON.parse(jsonLine);
    if (parsed.status >= 400) throw new Error(`adminSql HTTP ${parsed.status}: ${JSON.stringify(parsed.body).slice(0, 300)}`);
    return parsed.body;
  } finally {
    try { unlinkSync(tmp); } catch { /* already gone */ }
  }
}

// ---------- fixtures ----------
let campusCache = null;
export async function getCampus() {
  if (campusCache) return campusCache;
  const anon = anonClient();
  const camp = await anon.from("campuses").select("id").eq("is_active", true).limit(1).single();
  if (camp.error) throw new Error("campus lookup: " + camp.error.message);
  const meet = await anon
    .from("campus_meetup_points")
    .select("id")
    .eq("campus_id", camp.data.id)
    .eq("is_active", true)
    .limit(1)
    .single();
  if (meet.error) throw new Error("meetup lookup: " + meet.error.message);
  campusCache = { campusId: camp.data.id, meetupId: meet.data.id };
  return campusCache;
}

/**
 * Create a throwaway auth user + profile.
 * opts: { gender, profileExtra (merged into insert), verify (admin-SQL
 * student_status='verified'), driver (admin-SQL driver_status='verified'),
 * noProfile }
 */
export async function makeUser(label, opts = {}) {
  const client = anonClient();
  const email = `burntest-${RUN_TAG}-${label}@hu.edu.eg`;
  const password = "Bt!" + randomUUID();
  const su = await client.auth.signUp({
    email,
    password,
    options: { data: { name: "Burn Test " + label } },
  });
  if (su.error || !su.data.user) throw new Error(`signup ${label}: ${su.error?.message}`);
  const id = su.data.user.id;
  const user = { client, id, email, label, gender: opts.gender ?? "male" };
  if (!opts.noProfile) {
    const { campusId } = await getCampus();
    const ins = await client
      .from("user_profiles")
      .insert({
        user_id: id,
        full_name: "Burn Test " + label,
        faculty: "Engineering",
        gender: user.gender,
        university_email: email,
        campus_id: campusId,
        ...(opts.profileExtra ?? {}),
      })
      .select("user_id,full_name,student_status,driver_status,role_flags")
      .single();
    if (ins.error) throw new Error(`profile ${label}: ${ins.error.message}`);
    user.profile = ins.data;
    if ((opts.verify || opts.driver) && hasAdminSql) {
      const sets = [];
      if (opts.verify) sets.push("student_status='verified'");
      if (opts.driver) sets.push("driver_status='verified'");
      adminSql(`update public.user_profiles set ${sets.join(",")} where user_id='${id}';`);
      const reread = await client
        .from("user_profiles")
        .select("full_name,student_status,driver_status,role_flags")
        .eq("user_id", id)
        .single();
      user.profile = { user_id: id, ...reread.data };
    }
  }
  return user;
}

export function tripPayload({ campusId, meetupId, creatorId, ...over }) {
  const start = new Date(Date.now() + 3600e3);
  return {
    campus_id: campusId,
    creator_id: creatorId,
    trip_mode: "rider_split",
    meetup_point_id: meetupId,
    destination_label: `BURN-TEST-${RUN_TAG}`,
    destination_point: "POINT(31.326 30.0566)",
    departure_window_start: start.toISOString(),
    departure_window_end: new Date(start.getTime() + 1800e3).toISOString(),
    total_seats: 4,
    seats_available: 3,
    gender_policy: "any",
    boarding_pin: "1234",
    status: "matching",
    ...over,
  };
}

/** Create a trip + host participant row the way /commute/new does. */
export async function createGroupTrip(user, over = {}) {
  const { campusId, meetupId } = await getCampus();
  const ins = await user.client
    .from("trips")
    .insert(tripPayload({ campusId, meetupId, creatorId: user.id, ...over }))
    .select("id,status,seats_available,gender_policy,creator_id")
    .single();
  if (ins.error) throw new Error("trip insert: " + ins.error.message);
  const part = await user.client.from("trip_participants").insert({
    trip_id: ins.data.id,
    user_id: user.id,
    role: "split_host",
    status: "confirmed",
    seats_reserved: 1,
    dropoff_label: "BURN-TEST",
  });
  if (part.error) throw new Error("host participant insert: " + part.error.message);
  return ins.data;
}

// ---------- cleanup ----------
/**
 * Hard-delete everything this run created (scoped to RUN_TAG) via admin
 * SQL when available; otherwise client-side best effort + warning.
 * Returns true when residue was verified to be zero.
 */
export async function cleanup(users = []) {
  if (hasAdminSql) {
    const like = `burntest-${RUN_TAG}-%@hu.edu.eg`;
    const rows = adminSql(`
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.trip_messages where sender_id in (select user_id from burn)
        or trip_id in (select id from public.trips where creator_id in (select user_id from burn));
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.trip_participants where user_id in (select user_id from burn)
        or trip_id in (select id from public.trips where creator_id in (select user_id from burn));
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.settlements where payer_id in (select user_id from burn) or payee_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.trip_ratings where rater_id in (select user_id from burn) or ratee_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.safety_reports where reporter_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.verification_submissions where user_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.notifications where user_id in (select user_id from burn);
      delete from public.push_subscriptions where endpoint like '%burn-${RUN_TAG}%';
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.push_subscriptions where user_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.user_blocks where blocker_id in (select user_id from burn) or blocked_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.commute_intents where user_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.trips where creator_id in (select user_id from burn);
      with burn as (select user_id from public.user_profiles where university_email like '${like}')
      delete from public.vehicles where driver_id in (select user_id from burn);
      delete from public.user_profiles where university_email like '${like}';
      delete from auth.users where email like '${like}';
      select
        (select count(*) from public.user_profiles where university_email like '${like}') as profiles_left,
        (select count(*) from auth.users where email like '${like}') as auth_left,
        (select count(*) from public.trips where destination_label = 'BURN-TEST-${RUN_TAG}') as trips_left,
        (select count(*) from public.push_subscriptions where endpoint like '%burn-${RUN_TAG}%') as push_left;
    `);
    const left = rows?.[0] ?? {};
    const clean = ["profiles_left", "auth_left", "trips_left", "push_left"].every(
      (k) => Number(left[k]) === 0,
    );
    check("cleanup: zero residue (profiles/auth/trips/push)", clean, JSON.stringify(left));
    return clean;
  }
  // Client-side fallback: cancel trips/intents, delete what RLS allows.
  for (const u of users) {
    await u.client.from("trips").update({ status: "cancelled" }).eq("creator_id", u.id);
    await u.client.from("commute_intents").update({ status: "cancelled" }).eq("user_id", u.id);
    await u.client.from("vehicles").delete().eq("driver_id", u.id);
    await u.client.from("user_blocks").delete().eq("blocker_id", u.id);
    await u.client.from("notifications").update({ is_read: true }).eq("user_id", u.id);
    await u.client.auth.signOut();
  }
  console.log(
    `WARN cleanup: no admin SQL helper — throwaway profiles/auth users for tag ${RUN_TAG} remain; purge burntest-${RUN_TAG}-*@hu.edu.eg manually.`,
  );
  skip("cleanup: zero residue", "no admin SQL helper on this machine");
  return false;
}

/** Run a suite body with guaranteed cleanup + summary + exit code. */
export async function runSuite(name, body) {
  const users = [];
  const track = (u) => {
    users.push(u);
    return u;
  };
  let bodyError = null;
  try {
    await body(track);
  } catch (e) {
    bodyError = e;
    check(`${name}: suite body completed without throwing`, false, String(e?.message ?? e).slice(0, 200));
  } finally {
    try {
      await cleanup(users);
    } catch (e) {
      check("cleanup executed", false, String(e?.message ?? e).slice(0, 200));
    }
  }
  const failedCount = summary(name);
  process.exit(failedCount || bodyError ? 1 : 0);
}

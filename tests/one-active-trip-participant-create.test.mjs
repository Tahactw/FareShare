// One-active-trip creation participant check (pr-watch 2026-12-18 19:25).
//
// reserve_trip_seat / join_waitlist block creator-OR-participant of
// another live trip (#954), but guard_one_active_trip only checked
// trips the caller created, so a confirmed rider could still publish
// a second trip and sit active in two lobbies. Migration
// 20261218390000 mirrors reserve's active definition in the trigger;
// lock key and exception text are unchanged so the existing Arabic
// error mapping on /commute/new and /matches keeps working. No
// database connection; live behavior is verified with rollback
// probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read(
  "migrations/20261218390000_one_active_trip_participant_create.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const commuteNew = read("src/app/commute/new/page.tsx");
const matches = read("src/app/matches/page.tsx");

test("trip creation blocks active participants, not only creators", () => {
  const body = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.guard_one_active_trip"),
  );
  for (const needle of [
    "pg_advisory_xact_lock(hashtext(NEW.creator_id))",
    "t.status IN ('boarding', 'in_progress')",
    "t.status IN ('matching', 'locked')",
    "t.departure_window_end > now()",
    "t.creator_id = NEW.creator_id",
    "FROM public.trip_participants tp",
    "tp.trip_id = t.id",
    "tp.user_id = NEW.creator_id",
    "tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')",
    "RAISE EXCEPTION 'You already have an active trip'",
    "REVOKE ALL ON FUNCTION public.guard_one_active_trip()",
    "FROM PUBLIC, anon, authenticated",
  ]) {
    assert.ok(body.includes(needle), `migration missing ${needle}`);
  }
  // Waitlist holds no seat and stays a deliberate-policy item:
  // creation must not consult it.
  assert.ok(!body.includes("trip_waitlist"), "waitlist must not block creation");
  assert.ok(
    bundle.includes("20261218390000_one_active_trip_participant_create.sql"),
    "bundle missing migration",
  );
  // Both creation surfaces already map the unchanged exception.
  assert.ok(
    commuteNew.includes("/already have an active trip/i"),
    "commute/new error mapping missing",
  );
  assert.ok(
    matches.includes("/already have an active trip/i"),
    "matches error mapping missing",
  );
});

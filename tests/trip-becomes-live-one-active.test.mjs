// Contract (remy-work 2026-12-20): a trip that BECOMES live must
// not put its creator in two live trips. Creation/reserve/join all
// enforce one-active-trip, but an expired-window trip A is not live,
// so its creator could reserve on live B (or create live B) and then
// flip A matching -> locked -> boarding, ending creator of live A
// while participant/creator of live B. Migration 20261220100000
// extends the 20261220090000 BEFORE crossing trigger: after the
// per-user advisory lock, raise the creation exception if the
// creator is creator or active participant of ANOTHER live trip.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migrationPath =
  "migrations/20261220100000_trip_becomes_live_one_active.sql";
const migration = existsSync(path.join(root, migrationPath))
  ? read(migrationPath)
  : "";
const bundle = read("supabase/01_schema_bundle.sql");
const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");

test("becoming live blocks a creator active on another live trip", () => {
  assert.ok(
    migration.includes(
      "CREATE OR REPLACE FUNCTION public.lock_creator_on_trip_becomes_live()",
    ),
  );
  // Same user-global advisory lock as create/reserve/join/leave,
  // taken before the check so the flip serializes against bookings.
  const lockAt = migration.indexOf(
    "pg_advisory_xact_lock(hashtext(NEW.creator_id))",
  );
  const raiseAt = migration.indexOf(
    "RAISE EXCEPTION 'You already have an active trip'",
  );
  assert.ok(lockAt !== -1 && raiseAt !== -1 && lockAt < raiseAt);
  // Another trip only: the host participant row on this trip and
  // this trip itself never count against the creator.
  assert.ok(migration.includes("t.id <> NEW.id"));
  // Creator OR active participant, mirroring reserve_trip_seat.
  assert.ok(migration.includes("t.creator_id = NEW.creator_id"));
  assert.ok(migration.includes("FROM public.trip_participants tp"));
  assert.ok(migration.includes("tp.user_id = NEW.creator_id"));
  assert.ok(
    migration.includes(
      "tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')",
    ),
  );
  // Waitlist holds no seat and stays the AFTER trigger's business.
  assert.ok(!migration.includes("trip_waitlist"));
});

test("only the not-live -> live crossing is checked", () => {
  // NEW live, same definition as guard_one_active_trip.
  assert.ok(migration.includes("NEW.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("NEW.status IN ('matching', 'locked')"));
  assert.ok(migration.includes("NEW.departure_window_end > now()"));
  // OLD not live: normal locked -> boarding while the window was
  // open (already live) must not re-check or raise.
  assert.ok(migration.includes("OLD.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("OLD.status IN ('matching', 'locked')"));
  assert.ok(migration.includes("OLD.departure_window_end > now()"));
  // The other trip must itself be live by the same definition.
  assert.ok(migration.includes("t.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("t.status IN ('matching', 'locked')"));
  assert.ok(migration.includes("t.departure_window_end > now()"));
});

test("bundle carries the one-active crossing guard", () => {
  assert.ok(
    bundle.includes("20261220100000_trip_becomes_live_one_active.sql"),
  );
  assert.ok(bundle.includes("lock_creator_on_trip_becomes_live"));
});

test("lobby maps the blocked flip to the existing Arabic copy", () => {
  assert.ok(lobby.includes("/already have an active trip/i"));
  assert.ok(lobby.includes("عندك رحلة شغالة دلوقتي"));
});

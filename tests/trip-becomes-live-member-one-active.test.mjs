// Contract (remy-work 2026-12-20): a trip that BECOMES live must
// not put ANY member in two live trips. 20261220100000 covered the
// creator only; another participant of expired-window trip A could
// book live trip B while A was not live, and flipping A live left
// them active in both. Migration 20261220110000 extends the BEFORE
// crossing trigger: lock creator + every active participant in
// sorted user_id order, keep the creator check, then raise a
// distinct member exception the lobby maps to Arabic copy that does
// not name the member.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migrationPath =
  "migrations/20261220110000_trip_becomes_live_member_one_active.sql";
const migration = existsSync(path.join(root, migrationPath))
  ? read(migrationPath)
  : "";
const bundle = read("supabase/01_schema_bundle.sql");
const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");

test("crossing locks creator and active members in sorted order", () => {
  assert.ok(
    migration.includes(
      "CREATE OR REPLACE FUNCTION public.lock_creator_on_trip_becomes_live()",
    ),
  );
  const lockAt = migration.indexOf("pg_advisory_xact_lock(hashtext(u))");
  const creatorRaiseAt = migration.indexOf(
    "RAISE EXCEPTION 'You already have an active trip'",
  );
  const memberRaiseAt = migration.indexOf(
    "RAISE EXCEPTION 'A trip member already has an active trip'",
  );
  assert.ok(lockAt !== -1 && creatorRaiseAt !== -1 && memberRaiseAt !== -1);
  assert.ok(lockAt < creatorRaiseAt && creatorRaiseAt < memberRaiseAt);
  // Creator plus this trip's active participants, one sorted lock set.
  assert.ok(migration.includes("SELECT NEW.creator_id AS u"));
  assert.ok(migration.includes("UNION"));
  assert.ok(migration.includes("ORDER BY u"));
  assert.ok(
    migration.includes(
      "tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')",
    ),
  );
});

test("member active on another live trip blocks the flip", () => {
  // Members of THIS trip, creator excluded (own check above).
  assert.ok(migration.includes("member.trip_id = NEW.id"));
  assert.ok(migration.includes("member.user_id <> NEW.creator_id"));
  assert.ok(
    migration.includes(
      "member.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')",
    ),
  );
  // Another trip only, live by the same definition.
  assert.ok(migration.includes("t.id <> NEW.id"));
  assert.ok(migration.includes("t.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("t.status IN ('matching', 'locked')"));
  assert.ok(migration.includes("t.departure_window_end > now()"));
  // Creator OR active participant of that other trip.
  assert.ok(migration.includes("t.creator_id = member.user_id"));
  assert.ok(migration.includes("tp.user_id = member.user_id"));
  // Waitlist holds no seat and stays the AFTER trigger's business.
  assert.ok(!migration.includes("trip_waitlist"));
});

test("only the not-live -> live crossing is checked", () => {
  assert.ok(migration.includes("NEW.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("NEW.departure_window_end > now()"));
  assert.ok(migration.includes("OLD.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("OLD.departure_window_end > now()"));
});

test("bundle carries the member one-active crossing guard", () => {
  assert.ok(
    bundle.includes(
      "20261220110000_trip_becomes_live_member_one_active.sql",
    ),
  );
  assert.ok(
    bundle.includes("A trip member already has an active trip"),
  );
});

test("lobby maps the member block without naming the member", () => {
  assert.ok(lobby.includes("/member already has an active trip/i"));
  assert.ok(lobby.includes("في عضو في الجروب عنده رحلة شغالة دلوقتي"));
  // Creator copy stays distinct and reachable.
  assert.ok(lobby.includes("/already have an active trip/i"));
  assert.ok(lobby.includes("عندك رحلة شغالة دلوقتي"));
});

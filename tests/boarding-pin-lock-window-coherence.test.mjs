// Contract: a boarding PIN lockout is exactly 15 minutes at
// the table, not only in board_trip_with_pin_status -- the sole
// writer stamps locked_until = now() + 15min with
// updated_at = now() when attempts reaches 5 and returns
// 'locked' before any upsert while locked. The CHECK keeps a
// postgres/service bypass write from locking a participant
// out of boarding for years.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219640000_boarding_pin_lock_window_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("stored PIN lock ends exactly 15 minutes after its update stamp", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_boarding_pin_lock_window"));
  assert.ok(migration.includes("locked_until IS NULL"));
  assert.ok(
    migration.includes("locked_until = updated_at + interval '15 minutes'"),
  );
});

test("bundle carries the boarding PIN lock-window constraint", () => {
  assert.ok(bundle.includes("chk_boarding_pin_lock_window"));
});

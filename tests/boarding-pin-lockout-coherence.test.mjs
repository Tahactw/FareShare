// Contract: boarding_pin_attempts only ever holds the lockout
// writer form. board_trip_with_pin_status inserts attempts=1
// unlocked, increments on each wrong PIN, sets locked_until
// exactly when attempts reaches 5, resets an expired lock to 1
// unlocked, and deletes the row on success. The table CHECK
// keeps an admin/service write or RPC replacement from storing
// 5+ attempts with no lock (PIN brute force past the lockout
// threshold), a lock nobody earned, or an attempts=0 row.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219220000_boarding_pin_lockout_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("PIN lockout pairing is pinned at the writer form", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_boarding_pin_lockout_coherence",
    ),
  );
  assert.ok(migration.includes("attempts >= 1"));
  assert.ok(
    migration.includes("(locked_until IS NOT NULL) = (attempts >= 5)"),
  );
});

test("bundle carries the PIN lockout coherence constraint", () => {
  assert.ok(bundle.includes("chk_boarding_pin_lockout_coherence"));
});

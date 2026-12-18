// Contract: a cancelled participant (left / removed / switched)
// reads only their own trip_participants row, never the roster.
// The select policy must pass the non-cancelled status array to
// check_trip_participant; omitting it means any status qualifies.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218460000_cancelled_participant_roster_read.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const ARRAY =
  "ARRAY['requested', 'confirmed', 'arrived_meetup', 'boarded',";

test("roster policy passes the non-cancelled status array", () => {
  assert.ok(
    migration.includes(
      "CREATE POLICY trip_participants_select_participant_or_creator",
    ),
  );
  assert.ok(migration.includes(ARRAY));
  assert.ok(migration.includes("'completed', 'no_show']"));
  // Own-row and creator reads stay.
  assert.ok(migration.includes("user_id = public.current_auth_user_id()"));
  assert.ok(
    migration.includes("t.creator_id = public.current_auth_user_id()"),
  );
  // No two-argument (any-status) call in the new policy.
  assert.ok(
    !/check_trip_participant\(\s*trip_participants\.trip_id, public\.current_auth_user_id\(\)\s*\)/.test(
      migration,
    ),
  );
});

test("bundle's last roster policy occurrence carries the array", () => {
  const marker =
    "CREATE POLICY trip_participants_select_participant_or_creator";
  const last = bundle.lastIndexOf(marker);
  assert.ok(last > -1, "policy present in bundle");
  const tail = bundle.slice(last, last + 900);
  assert.ok(tail.includes(ARRAY), "last bundle policy has status array");
  assert.ok(tail.includes("'completed', 'no_show']"));
});

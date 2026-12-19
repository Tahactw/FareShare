// Contract: a boarding-PIN attempt row must belong to a
// participant of that trip. board_trip_with_pin_status is the
// sole writer and requires an arrived_meetup participant row,
// but the table FKs were single-column, so a bypass write
// could pre-lock any student out of boarding any trip.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219520000_boarding_pin_attempt_participant_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const rpc = read(
  "migrations/20261217120000_audit_batch_pin_suspension_block_members_destination.sql",
);

test("RPC gates PIN attempts to arrived participants", () => {
  assert.ok(rpc.includes("board_trip_with_pin_status"));
  assert.ok(rpc.includes("status = 'arrived_meetup'"));
  assert.ok(rpc.includes("INSERT INTO public.boarding_pin_attempts"));
});

test("composite participant coherence FK pinned, cascade set", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT boarding_pin_attempts_participant_fkey",
    ),
  );
  assert.ok(migration.includes("FOREIGN KEY (trip_id, user_id)"));
  assert.ok(
    migration.includes(
      "REFERENCES public.trip_participants(trip_id, user_id)",
    ),
  );
  assert.ok(migration.includes("ON DELETE CASCADE"));
  assert.ok(
    bundle.includes(
      "20261219520000_boarding_pin_attempt_participant_coherence",
    ),
  );
  assert.ok(bundle.includes("boarding_pin_attempts_participant_fkey"));
});

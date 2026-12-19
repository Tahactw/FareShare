// Contract: trip_participants.cancellation_reason is pinned to
// exactly the set its live writers stamp, only on cancelled rows
// (NULL = voluntary leave). It was length-capped only, while
// join_waitlist / offer_next_waitlisted branch on
// 'removed_by_creator' to refuse re-entry.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219440000_cancellation_reason_exact_set.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const removal = read(
  "migrations/20261218110000_participant_removal_noshow.sql",
);
const reserve = read("migrations/20261218240000_reserve_cancels_waitlist.sql");
const waitlist = read("migrations/20261218120000_smart_waitlist.sql");

const REASONS = [
  "switched_trip",
  "removed_by_creator",
  "arrived_not_boarded",
  "trip_completed",
  "stale_trip_expired",
];

test("writer literals are the pinned set", () => {
  assert.ok(reserve.includes("cancellation_reason = 'switched_trip'"));
  assert.ok(removal.includes("cancellation_reason = 'removed_by_creator'"));
  assert.ok(removal.includes("'arrived_not_boarded'"));
  assert.ok(removal.includes("'trip_completed'"));
  assert.ok(waitlist.includes("p_reason = 'stale_trip_expired'"));
  // Readers branch on the removal reason.
  assert.ok(waitlist.includes("cancellation_reason = 'removed_by_creator'"));
});

test("cancellation_reason exact-set + status pairing CHECK pinned", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_participants_cancellation_reason_exact",
    ),
  );
  for (const r of REASONS) {
    assert.ok(migration.includes(`'${r}'`), `missing reason ${r}`);
  }
  assert.ok(migration.includes("status = 'cancelled'"));
  assert.ok(
    migration.includes("status <> 'cancelled' AND cancellation_reason IS NULL"),
  );
  assert.ok(bundle.includes("20261219440000_cancellation_reason_exact_set"));
  assert.ok(bundle.includes("chk_participants_cancellation_reason_exact"));
});

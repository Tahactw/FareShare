// Contract: a settlement's payer, payee and disputer must
// all be participants of its trip. The insert RLS policy
// pins payer = active participant and payee = trip creator
// (always a host participant, kept after leaving), and the
// guard re-checks the payer row, but the table FKs were
// single-column to user_profiles -- a bypass write could
// record a cash fare owed to, or disputed by, a non-member.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219470000_settlement_party_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const policy = read(
  "migrations/20261209203000_fix_participants_recursion_and_grants.sql",
);
const guard = read(
  "migrations/20261218140000_settlement_dispute_resolution.sql",
);

test("writers pin payer participant and payee creator", () => {
  assert.ok(policy.includes("settlements_insert_payer"));
  assert.ok(policy.includes("t.creator_id = settlements.payee_id"));
  assert.ok(
    guard.includes(
      "WHERE trip_id = NEW.trip_id AND user_id = NEW.payer_id",
    ),
  );
});

test("composite settlement-party FKs pinned, no cascade added", () => {
  for (const [name, cols] of [
    ["settlements_payer_participant_fkey", "(trip_id, payer_id)"],
    ["settlements_payee_participant_fkey", "(trip_id, payee_id)"],
    [
      "settlements_disputed_by_participant_fkey",
      "(trip_id, disputed_by)",
    ],
  ]) {
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
    assert.ok(migration.includes(`FOREIGN KEY ${cols}`), cols);
  }
  assert.equal(
    migration.split(
      "REFERENCES public.trip_participants(trip_id, user_id)",
    ).length - 1,
    3,
  );
  assert.ok(!migration.includes("ON DELETE CASCADE"));
  assert.ok(bundle.includes("20261219470000_settlement_party_coherence"));
  assert.ok(bundle.includes("settlements_payee_participant_fkey"));
});

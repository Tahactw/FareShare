// Contract: trip_participants.intent_id and
// trip_waitlist.intent_id must belong to the row's own user.
// Writers enforced it (reserve_trip_seat / join_waitlist) but
// the table FKs were single-column and guard_participant_insert
// never mentions intent_id, so a bypass write could attach
// another student's intent to a booking/waitlist row.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219450000_intent_owner_coherence.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const reserve = read("migrations/20261218240000_reserve_cancels_waitlist.sql");
const waitlist = read("migrations/20261218120000_smart_waitlist.sql");

test("writers pin intent to the row owner", () => {
  assert.ok(reserve.includes("v_intent.user_id <> v_user_id"));
  assert.ok(reserve.includes("Commute intent not owned by the caller"));
  assert.ok(
    waitlist.includes("WHERE id = p_intent_id AND user_id = v_uid"),
  );
});

test("composite intent-owner FKs pinned, delete actions preserved", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT commute_intents_id_user_id_key"),
  );
  assert.ok(migration.includes("UNIQUE (id, user_id)"));
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT trip_participants_intent_owner_fkey",
    ),
  );
  assert.ok(
    migration.includes("ADD CONSTRAINT trip_waitlist_intent_owner_fkey"),
  );
  assert.equal(
    migration.split("FOREIGN KEY (intent_id, user_id)").length - 1,
    2,
  );
  assert.equal(
    migration.split("REFERENCES public.commute_intents(id, user_id)")
      .length - 1,
    2,
  );
  // Waitlist keeps SET NULL, narrowed to intent_id only.
  assert.ok(migration.includes("ON DELETE SET NULL (intent_id)"));
  assert.ok(bundle.includes("20261219450000_intent_owner_coherence"));
  assert.ok(bundle.includes("trip_participants_intent_owner_fkey"));
  assert.ok(bundle.includes("trip_waitlist_intent_owner_fkey"));
});

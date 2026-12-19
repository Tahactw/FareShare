// Contract: a chat message must come from a participant of
// that trip. The lobby client sends as itself and RLS
// requires an active participant row, and every
// system-message writer stamps a participant too, but the
// table FKs were single-column, so a bypass write could
// impersonate any student inside any trip's group chat.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219490000_message_sender_participant_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const policy = read("migrations/20261209203000_fix_participants_recursion_and_grants.sql");

test("RLS pins sender to an active participant of the trip", () => {
  assert.ok(
    policy.includes("trip_messages_insert_active_participant"),
  );
  assert.ok(policy.includes("sender_id = public.current_auth_user_id()"));
  assert.ok(policy.includes("public.check_trip_participant("));
});

test("composite sender coherence FK pinned, cascade set", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT trip_messages_sender_participant_fkey",
    ),
  );
  assert.ok(migration.includes("FOREIGN KEY (trip_id, sender_id)"));
  assert.ok(
    migration.includes(
      "REFERENCES public.trip_participants(trip_id, user_id)",
    ),
  );
  assert.ok(migration.includes("ON DELETE CASCADE"));
  assert.ok(
    bundle.includes(
      "20261219490000_message_sender_participant_coherence",
    ),
  );
  assert.ok(bundle.includes("trip_messages_sender_participant_fkey"));
});

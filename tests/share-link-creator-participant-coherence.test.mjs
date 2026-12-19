// Contract: a family share link must be created by a member
// of that trip. create_trip_share_link is the sole writer and
// requires trip_share_caller_is_member, but the table FKs were
// single-column, so a bypass write could mint a live share
// link for any trip in any student's name.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219510000_share_link_creator_participant_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const rpc = read("migrations/20261218170000_sos_and_trip_share_links.sql");

test("RPC gates link creation to trip members", () => {
  assert.ok(rpc.includes("create_trip_share_link"));
  assert.ok(rpc.includes("trip_share_caller_is_member"));
  assert.ok(rpc.includes("not_trip_member"));
});

test("composite creator coherence FK pinned, cascade set", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT trip_share_links_creator_participant_fkey",
    ),
  );
  assert.ok(migration.includes("FOREIGN KEY (trip_id, created_by)"));
  assert.ok(
    migration.includes(
      "REFERENCES public.trip_participants(trip_id, user_id)",
    ),
  );
  assert.ok(migration.includes("ON DELETE CASCADE"));
  assert.ok(
    bundle.includes(
      "20261219510000_share_link_creator_participant_coherence",
    ),
  );
  assert.ok(
    bundle.includes("trip_share_links_creator_participant_fkey"),
  );
});

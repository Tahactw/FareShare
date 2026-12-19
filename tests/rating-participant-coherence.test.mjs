// Contract: a trip rating must rate the trip creator and
// come from a participant of that trip. The client inserts
// ratee_id = trip.creator_id and RLS requires both pairings,
// but the table FKs were single-column, so a bypass write
// could fold a fake rating into any student's
// rating_avg/rating_count via the recompute trigger.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219480000_rating_participant_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const policy = read("migrations/20261212073500_rating_boarded_gate.sql");
const client = read("src/app/trips/[id]/summary/ClientPage.tsx");

test("writer and RLS pin ratee to creator, rater to participant", () => {
  assert.ok(client.includes("ratee_id: trip.creator_id"));
  assert.ok(policy.includes("t.creator_id = trip_ratings.ratee_id"));
  assert.ok(policy.includes("tp.user_id = trip_ratings.rater_id"));
});

test("composite rating coherence FKs pinned, cascades preserved", () => {
  assert.ok(migration.includes("ADD CONSTRAINT trips_id_creator_id_key"));
  assert.ok(migration.includes("UNIQUE (id, creator_id)"));
  assert.ok(
    migration.includes("ADD CONSTRAINT trip_ratings_creator_fkey"),
  );
  assert.ok(migration.includes("FOREIGN KEY (trip_id, ratee_id)"));
  assert.ok(
    migration.includes("REFERENCES public.trips(id, creator_id)"),
  );
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT trip_ratings_rater_participant_fkey",
    ),
  );
  assert.ok(migration.includes("FOREIGN KEY (trip_id, rater_id)"));
  assert.ok(
    migration.includes(
      "REFERENCES public.trip_participants(trip_id, user_id)",
    ),
  );
  assert.equal(
    migration.split("ON DELETE CASCADE").length - 1 >= 2,
    true,
  );
  assert.ok(
    bundle.includes("20261219480000_rating_participant_coherence"),
  );
  assert.ok(bundle.includes("trip_ratings_creator_fkey"));
  assert.ok(bundle.includes("trip_ratings_rater_participant_fkey"));
});

// Contract: a live-tracking position must come from the
// trip's own creator/driver. Insert/update RLS requires
// user_id = caller = trips.creator_id on a driver_carpool
// trip, and the client only upserts its own creator row,
// but the table FKs were single-column, so a bypass write
// could impersonate any student as a trip's driver and feed
// members (and the family share link) a fake live location.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219500000_live_position_creator_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const policy = read("migrations/20261216213000_tracking_trip_window_guard.sql");
const unique = read("migrations/20261219480000_rating_participant_coherence.sql");

test("RLS pins position writer to the trip creator, driver trips only", () => {
  assert.ok(policy.includes("trip_live_positions_insert_creator"));
  assert.ok(policy.includes("trip_live_positions_update_creator"));
  assert.ok(policy.includes("user_id = public.current_auth_user_id()"));
  assert.ok(policy.includes("t.creator_id = public.current_auth_user_id()"));
  assert.ok(policy.includes("t.trip_mode = 'driver_carpool'"));
});

test("composite creator coherence FK pinned, cascade set", () => {
  assert.ok(unique.includes("UNIQUE (id, creator_id)"));
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT trip_live_positions_creator_coherence_fkey",
    ),
  );
  assert.ok(migration.includes("FOREIGN KEY (trip_id, user_id)"));
  assert.ok(migration.includes("REFERENCES public.trips(id, creator_id)"));
  assert.ok(migration.includes("ON DELETE CASCADE"));
  assert.ok(
    bundle.includes("20261219500000_live_position_creator_coherence"),
  );
  assert.ok(bundle.includes("trip_live_positions_creator_coherence_fkey"));
});

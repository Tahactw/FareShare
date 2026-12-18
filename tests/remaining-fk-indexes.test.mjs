// Contract: every remaining live single-column FK (retired
// departure_rooms excluded) has an index with the FK column
// first, so parent deletes and the share-link exit-revoke /
// meetup-point-by-campus lookups do not seq-scan child tables.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261218500000_remaining_fk_indexes.sql");
const bundle = read("supabase/01_schema_bundle.sql");

const INDEXES = [
  "idx_boarding_pin_attempts_trip",
  "idx_campus_meetup_points_campus",
  "idx_commute_intents_campus",
  "idx_safety_reports_reviewed_by",
  "idx_settlements_disputed_by",
  "idx_trip_participants_intent",
  "idx_trip_ratings_rater",
  "idx_trip_share_links_creator",
  "idx_trips_meetup_point",
  "idx_trips_vehicle",
  "idx_user_profiles_campus",
  "idx_verification_reviewed_by",
];

test("migration creates every index idempotently", () => {
  for (const name of INDEXES) {
    assert.ok(migration.includes(`CREATE INDEX IF NOT EXISTS ${name}`), name);
  }
  assert.ok(
    migration.includes("ON public.trip_share_links (created_by, trip_id)"),
  );
  assert.ok(!migration.includes("departure_rooms ("));
});

test("bundle carries the indexes", () => {
  for (const name of INDEXES) {
    assert.ok(bundle.includes(name), name);
  }
});

test("client meetup-point-by-campus query shape still exists", () => {
  const page = read("src/app/commute/new/page.tsx");
  assert.ok(page.includes(".from('campus_meetup_points')"));
  assert.ok(page.includes(".eq('campus_id', campusId)"));
});

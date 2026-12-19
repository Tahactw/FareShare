// Contract: a trip/intent campus must be its owner's profile
// campus. Writers take campus_id from the owner profile, but
// the table FKs were single-column, so a bypass write could
// store a journey on a campus the owner does not belong to.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219540000_owner_campus_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const commuteNew = read("src/app/commute/new/page.tsx");
const matches = read("src/app/matches/page.tsx");

test("writers take campus from the owner profile/intent", () => {
  assert.ok(commuteNew.includes(".select('campus_id')"));
  assert.ok(commuteNew.includes("campusFromProfile"));
  assert.ok(matches.includes("campus_id: intent.campus_id"));
});

test("owner-campus composite FKs pinned, update cascade set", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT user_profiles_user_id_campus_id_key",
    ),
  );
  assert.ok(migration.includes("UNIQUE (user_id, campus_id)"));
  assert.ok(migration.includes("ADD CONSTRAINT trips_creator_campus_fkey"));
  assert.ok(migration.includes("FOREIGN KEY (creator_id, campus_id)"));
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT commute_intents_owner_campus_fkey",
    ),
  );
  assert.ok(migration.includes("FOREIGN KEY (user_id, campus_id)"));
  assert.ok(
    migration.includes(
      "REFERENCES public.user_profiles(user_id, campus_id)",
    ),
  );
  assert.ok(migration.includes("ON UPDATE CASCADE"));
  assert.ok(
    bundle.includes("20261219540000_owner_campus_coherence"),
  );
  assert.ok(bundle.includes("trips_creator_campus_fkey"));
  assert.ok(bundle.includes("commute_intents_owner_campus_fkey"));
});

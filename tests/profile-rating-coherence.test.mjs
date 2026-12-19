// Contract: user_profiles rating_avg/rating_count keep one of
// the two server-maintained shapes -- unrated 5.00/0 (insert
// guard forces it, trust card hides the average at count 0)
// or a counted average of 1..5 stars (recompute trigger).
// The migration pins the pairing at the table so a bypass
// write cannot store an unrated zero or an impossible
// sub-1 counted average.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219570000_profile_rating_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("rating pairing CHECK covers both legitimate shapes", () => {
  assert.ok(migration.includes("chk_profiles_rating_coherence"));
  assert.ok(
    migration.includes("(rating_count = 0 AND rating_avg = 5.00)"),
  );
  assert.ok(
    migration.includes(
      "(rating_count > 0 AND rating_avg BETWEEN 1 AND 5)",
    ),
  );
});

test("writers store exactly those shapes", () => {
  // Insert guard forces the unrated default.
  assert.ok(bundle.includes("NEW.rating_avg := 5.00;"));
  assert.ok(bundle.includes("NEW.rating_count := 0;"));
  // Recompute trigger averages 1..5 stars and counts them.
  assert.ok(bundle.includes("ROUND(AVG(stars)::numeric, 2)"));
  assert.ok(
    bundle.includes(
      "rating_count = (SELECT COUNT(*) FROM public.trip_ratings",
    ),
  );
  assert.ok(bundle.includes("20261219570000_profile_rating_coherence"));
  assert.ok(bundle.includes("chk_profiles_rating_coherence"));
});

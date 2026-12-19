// Contract: server-maintained values carry table-level CHECKs at
// exactly the forms their guards/RPCs write — profile rating_avg
// 0..5 with non-negative rating/no-show counts, boarding_pin a
// 4-digit 1000..9999 PIN, share-link token_hash 64 lowercase hex
// (sha256) — so a guard edit/bypass cannot store values the
// matching score, trust card, boarding verify, or shared-trip
// lookup never expect.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219070000_server_maintained_value_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const CONSTRAINTS = [
  ["chk_profiles_rating_avg_range", "CHECK (rating_avg BETWEEN 0 AND 5)"],
  ["chk_profiles_rating_count_nonneg", "CHECK (rating_count >= 0)"],
  ["chk_profiles_no_show_count_nonneg", "CHECK (no_show_count >= 0)"],
  [
    "chk_trips_boarding_pin_format",
    "CHECK (boarding_pin ~ '^[1-9][0-9]{3}$')",
  ],
  [
    "chk_share_links_token_hash_format",
    "CHECK (token_hash ~ '^[0-9a-f]{64}$')",
  ],
];

test("migration adds all five server-maintained CHECKs", () => {
  for (const [name, check] of CONSTRAINTS) {
    assert.ok(
      migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`),
      `${name} drop-if-exists for idempotent re-apply`,
    );
    assert.ok(
      migration.includes(`ADD CONSTRAINT ${name}`),
      `${name} added`,
    );
    assert.ok(migration.includes(check), `${name} predicate: ${check}`);
  }
});

test("bundle carries all five constraints", () => {
  for (const [name] of CONSTRAINTS) {
    assert.ok(bundle.includes(name), `${name} present in bundle`);
  }
  assert.ok(
    bundle.includes("20261219070000_server_maintained_value_checks.sql"),
    "migration listed in bundle",
  );
});

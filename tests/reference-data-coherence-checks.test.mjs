// Contract: vehicles.is_default is always TRUE (one car per
// driver; guard_vehicle_write forces it for non-admin writes),
// campuses always carry at least one allowed email domain and a
// lowercase-hyphen slug, and campus/meetup display names are
// non-blank and bounded. The table CHECKs keep an admin/service
// write (the vehicle guard returns NEW untouched there) or a
// guard replacement from storing the incoherent forms; the one
// live vehicle row found with is_default = FALSE is backfilled.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219260000_reference_data_coherence_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("vehicles is_default backfilled then pinned TRUE", () => {
  assert.ok(
    migration.includes(
      "UPDATE public.vehicles SET is_default = TRUE WHERE NOT is_default",
    ),
  );
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_vehicles_is_default_true"),
  );
  assert.ok(migration.includes("CHECK (is_default)"));
});

test("campuses keep domains, slug form and bounded name", () => {
  assert.ok(
    migration.includes("chk_campuses_email_domains_nonempty"),
  );
  assert.ok(
    migration.includes("cardinality(allowed_email_domains) >= 1"),
  );
  assert.ok(migration.includes("chk_campuses_slug_format"));
  assert.ok(
    migration.includes("slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'"),
  );
  assert.ok(migration.includes("chk_campuses_name_len"));
});

test("meetup point name non-blank bounded, hint bounded", () => {
  assert.ok(migration.includes("chk_meetup_points_name_len"));
  assert.ok(migration.includes("chk_meetup_points_hint_len"));
  assert.ok(
    migration.includes("char_length(landmark_hint) <= 300"),
  );
});

test("bundle carries the reference-data constraints", () => {
  for (const name of [
    "chk_vehicles_is_default_true",
    "chk_campuses_email_domains_nonempty",
    "chk_campuses_slug_format",
    "chk_campuses_name_len",
    "chk_meetup_points_name_len",
    "chk_meetup_points_hint_len",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});

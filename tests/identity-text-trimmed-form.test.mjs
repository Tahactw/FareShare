// Contract: identity text keeps the writer trimmed form --
// vehicle make/model/color/plate, the trip vehicle snapshot,
// profile full_name and safety-report description are stored
// trimmed by every legitimate writer; NULL name/snapshot
// fields stay legal.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219610000_identity_text_trimmed_form.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const vehiclePage = read("src/app/driver/vehicles/page.tsx");
const onboarding = read("src/app/onboarding/page.tsx");
const safetyPage = read("src/app/safety/page.tsx");

test("trimmed-form CHECKs pin vehicle, snapshot, name, description", () => {
  for (const name of [
    "chk_vehicles_identity_text_trimmed",
    "chk_trips_vehicle_snapshot_text_trimmed",
    "chk_profiles_full_name_trimmed",
    "chk_safety_reports_description_trimmed",
  ]) {
    assert.ok(migration.includes(name), name);
    assert.ok(bundle.includes(name), `bundle ${name}`);
  }
  assert.ok(migration.includes("plate_number = btrim(plate_number)"));
  assert.ok(
    migration.includes(
      "vehicle_plate_number = btrim(vehicle_plate_number)",
    ),
  );
  assert.ok(
    migration.includes(
      "full_name IS NULL OR full_name = btrim(full_name)",
    ),
  );
  assert.ok(migration.includes("description = btrim(description)"));
  assert.ok(
    bundle.includes("20261219610000_identity_text_trimmed_form"),
  );
});

test("writers store exactly those shapes", () => {
  // Vehicle form strips invisible controls + trims all four
  // identity fields (20261221010000) and stores the cleaned values.
  assert.ok(
    vehiclePage.includes(
      "const cleanMake = stripInvisibleControls(form.make).trim();",
    ),
  );
  assert.ok(
    vehiclePage.includes(
      "const cleanPlate = stripInvisibleControls(form.plateNumber).trim();",
    ),
  );
  assert.ok(vehiclePage.includes("make: cleanMake,"));
  assert.ok(vehiclePage.includes("plate_number: cleanPlate,"));
  // Onboarding stores the stripped, trimmed name.
  assert.ok(
    onboarding.includes(
      "const cleanName = stripInvisibleControls(fullName).trim();",
    ),
  );
  assert.ok(onboarding.includes("full_name: cleanName,"));
  // Safety form stores the trimmed description; the SOS
  // template has no leading/trailing space.
  assert.ok(safetyPage.includes("const cleanDescription = stripInvisibleControlsMultiline(description).trim();"));
  assert.ok(bundle.includes("'SOS من داخل الرحلة (الحالة: '"));
});

// Regression (remy-work 2026-12-21): destination_label stripped
// bidi/control marks at write with DB CHECKs (20261220150000), but
// chat bodies, full_name and vehicle make/model/color/plate stored
// trim() only, so an RLO/isolate in a name, plate or message
// visually reversed what other members read. Contract: one shared
// stripInvisibleControls at every write site + DB CHECKs forbidding
// the same set; ZWNJ/ZWJ stay legal.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { stripInvisibleControls } from "../src/lib/invisible-controls.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("strips bidi overrides, isolates, marks and controls", () => {
  assert.equal(stripInvisibleControls("كريم\u202e123\u202c"), "كريم123");
  assert.equal(stripInvisibleControls("\u2066أ ب ج ١٢٣\u2069"), "أ ب ج ١٢٣");
  assert.equal(stripInvisibleControls("a\u200bb\u200ec\u200fd\ufeffe"), "abcde");
  assert.equal(stripInvisibleControls("a\u0007b\u0085c\u2060d"), "abcd");
  assert.equal(stripInvisibleControls("\u202a\u202b\u202d\u2061\u2064"), "");
});

test("keeps ZWNJ, ZWJ and ordinary Arabic/emoji text", () => {
  assert.equal(stripInvisibleControls("محمد\u200cرضا"), "محمد\u200cرضا");
  assert.equal(stripInvisibleControls("👨\u200d👩\u200d👧"), "👨\u200d👩\u200d👧");
  assert.equal(stripInvisibleControls("هيونداي إلنترا فضي"), "هيونداي إلنترا فضي");
});

test("every write site strips before storing", () => {
  assert.match(
    read("src/app/trips/[id]/lobby/ClientPage.tsx"),
    /const cleanBody = capCodePoints\(\s*stripInvisibleControls\(body\)\.trim\(\),\s*500,\s*\);/,
  );
  assert.match(
    read("src/app/onboarding/page.tsx"),
    /const cleanName = stripInvisibleControls\(fullName\)\.trim\(\);/,
  );
  assert.match(
    read("src/app/auth/AuthClient.tsx"),
    /const cleanName = stripInvisibleControls\(name\)\.trim\(\);/,
  );
  const vehicles = read("src/app/driver/vehicles/page.tsx");
  for (const field of ["make", "model", "color", "plateNumber"]) {
    assert.match(
      vehicles,
      new RegExp(`stripInvisibleControls\\(form\\.${field}\\)\\.trim\\(\\)`),
    );
  }
});

test("migration CHECKs forbid the same set at rest", () => {
  const migration = read(
    "migrations/20261221010000_invisible_controls_free_text.sql",
  );
  for (const table of ["trip_messages", "user_profiles", "vehicles"]) {
    assert.match(migration, new RegExp(`ALTER TABLE public\\.${table}`));
  }
  assert.match(migration, /chk_messages_body_no_invisible_controls/);
  assert.match(migration, /chk_profiles_full_name_no_invisible_controls/);
  assert.match(migration, /chk_vehicles_no_invisible_controls/);
  assert.ok(
    read("supabase/01_schema_bundle.sql").includes(
      "chk_vehicles_no_invisible_controls",
    ),
  );
});

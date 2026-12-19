// Contract: max_wait_minutes is exactly a picker value
// {5,10,15,20,30} on trips and commute_intents -- the
// commute/new segmented picker is the only writer, so the
// table must not accept in-range non-picker waits (7/12/25).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219400000_max_wait_picker_exact_form.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const picker = read("src/app/commute/new/page.tsx");

test("picker offers exactly 5/10/15/20/30", () => {
  assert.ok(picker.includes("[5, 10, 15, 20, 30].map((minutes)"));
});

test("trips max_wait pinned to picker set", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_trips_max_wait_picker"));
  assert.ok(migration.includes("CHECK (max_wait_minutes IN (5, 10, 15, 20, 30))"));
  assert.ok(bundle.includes("chk_trips_max_wait_picker"));
});

test("intents max_wait pinned to picker set", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_intents_max_wait"));
  assert.ok(bundle.includes("20261219400000_max_wait_picker_exact_form"));
});

// Regression (remy-work 2026-12-20): the «أخرى» written destination
// (#1439/#1444) is creator-entered free text shown on the public
// home browse, matches, lobby and family track page. The share
// invite sanitized the label, but storage/display did not, so a
// phone/email/URL/coordinate typed as the "area" rendered raw
// everywhere (phone is private-optional, never shown to students).
// Contract: one shared sanitizer at write time (commute/new) and in
// the invite, plus DB CHECKs forbidding the same shapes at rest.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { sanitizeDestinationLabel } from "../src/lib/trip-share.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("written label strips phone/email/URL/coordinate shapes", () => {
  assert.equal(sanitizeDestinationLabel("شبرا 0100 123 4567", 50), "شبرا");
  assert.equal(sanitizeDestinationLabel("٠١٠٠١٢٣٤٥٦٧", 50), "");
  assert.equal(sanitizeDestinationLabel("حلوان name@instapay", 50), "حلوان");
  assert.equal(
    sanitizeDestinationLabel("الجيزة https://maps.example/30.04442,31.23571", 50),
    "الجيزة",
  );
  assert.equal(sanitizeDestinationLabel("30.04442, 31.23571", 50), "");
  assert.equal(sanitizeDestinationLabel("شبرا\u202e0100\u200b1234567", 50), "شبرا");
});

test("short numbers that belong in area names survive", () => {
  assert.equal(sanitizeDestinationLabel("6 أكتوبر", 50), "6 أكتوبر");
  assert.equal(sanitizeDestinationLabel("الحي ٧", 50), "الحي ٧");
  assert.equal(sanitizeDestinationLabel("بوابة 3", 50), "بوابة 3");
  assert.equal(sanitizeDestinationLabel("كيلو 4.5", 50), "كيلو 4.5");
  assert.equal(sanitizeDestinationLabel("جيزة", 50), "جيزة");
});

test("commute/new sanitizes the written label before storing", () => {
  const page = read("src/app/commute/new/page.tsx");
  assert.ok(page.includes("from '@/lib/trip-share'"));
  assert.ok(page.includes("sanitizeDestinationLabel("));
  assert.ok(!page.includes("destination.trim().slice(0, CUSTOM_DESTINATION_MAX)"));
});

test("invite uses the same shared sanitizer", () => {
  const share = read("src/lib/trip-share.ts");
  assert.ok(share.includes("export function sanitizeDestinationLabel"));
});

test("migration CHECKs forbid the same shapes at rest, bundle carries it", () => {
  const migration = read(
    "migrations/20261220150000_custom_destination_label_sanitize.sql",
  );
  const bundle = read("supabase/01_schema_bundle.sql");
  for (const name of [
    "chk_trips_destination_label_clean",
    "chk_intents_destination_label_clean",
    "chk_participants_dropoff_label_clean",
  ]) {
    assert.ok(migration.includes(name), name);
    assert.ok(bundle.includes(name), `bundle ${name}`);
  }
  assert.ok(migration.includes("translate(destination_label"));
  assert.ok(bundle.includes("20261220150000_custom_destination_label_sanitize.sql"));
});

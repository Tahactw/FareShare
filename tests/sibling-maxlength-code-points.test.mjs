// Regression (pr-watch 2026-12-21): the remaining free-text inputs
// used HTML maxLength, which counts UTF-16 units, while every DB
// cap is Postgres char_length (code points): admin reject reasons
// 500 (verifications + driver subscriptions), full name 200 (auth
// signup + onboarding), vehicle make/model/color 60 + plate 30,
// refund InstaPay 120 (cancel + edit), admin refund reference 64.
// Astral characters (emoji) were truncated at half the legal
// length. Contract (lobby chat / safety / dispute pattern): cap by
// code points in onChange (IME composition left alone, capped on
// composition end), no maxLength attribute. The meetup PIN keeps
// maxLength={4}: it is normalized to ASCII digits, so UTF-16 units
// equal code points there.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { capCodePoints } from "../src/lib/invisible-controls.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// [file, caps expected as capCodePoints(..., N) call count]
// Each field contributes onChange + onCompositionEnd = 2 calls.
const FIELDS = [
  ["src/app/admin/verifications/page.tsx", { 500: 2 }],
  ["src/components/AdminDriverSubscriptions.tsx", { 500: 2, 64: 2 }],
  ["src/app/auth/AuthClient.tsx", { 200: 2 }],
  ["src/app/onboarding/page.tsx", { 200: 2 }],
  ["src/app/driver/vehicles/page.tsx", { 60: 6, 30: 2 }],
  ["src/components/DriverSubscriptionCard.tsx", { 120: 4 }],
];

test("every sibling field caps by code points, no maxLength", () => {
  for (const [file, caps] of FIELDS) {
    const src = read(file);
    assert.doesNotMatch(src, /maxLength=\{\d+\}/, `${file} still has maxLength`);
    assert.match(src, /isComposing/, `${file} missing IME guard`);
    assert.match(src, /onCompositionEnd/, `${file} missing composition cap`);
    for (const [cap, count] of Object.entries(caps)) {
      const calls =
        src.match(new RegExp(`capCodePoints\\([^)]*?,\\s*${cap}\\)`, "g")) ??
        [];
      // Vehicle fields pass the cap on its own line; count the
      // looser form too.
      const loose =
        src.match(new RegExp(`capCodePoints\\([\\s\\S]{0,60}?,\\s*${cap},?\\s*\\)`, "g")) ??
        [];
      assert.equal(
        Math.max(calls.length, loose.length),
        count,
        `${file} cap ${cap}: expected ${count} capCodePoints calls`,
      );
    }
  }
});

test("meetup PIN is the only maxLength left in src (ASCII digits)", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(full);
      return entry.name.endsWith(".tsx") ? [full] : [];
    });
  const offenders = [];
  for (const file of walk(path.join(root, "src"))) {
    const src = readFileSync(file, "utf8");
    for (const match of src.matchAll(/maxLength=\{(\d+)\}/g)) {
      offenders.push(`${path.relative(root, file)}:${match[1]}`);
    }
  }
  assert.deepEqual(offenders, ["src/app/trips/[id]/meetup/ClientPage.tsx:4"]);
});

test("legal astral text survives each cap whole", () => {
  for (const cap of [500, 200, 120, 64, 60, 30]) {
    // cap emoji = cap code points / 2*cap UTF-16 units: legal in
    // the DB, previously cut to cap/2 by maxLength.
    assert.equal(capCodePoints("😀".repeat(cap), cap), "😀".repeat(cap));
    assert.equal([...capCodePoints("😀".repeat(cap + 10), cap)].length, cap);
  }
});

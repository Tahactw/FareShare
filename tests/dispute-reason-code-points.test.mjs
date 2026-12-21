// Regression (remy-work 2026-12-21): both summary dispute
// textareas used HTML maxLength={280}, which counts UTF-16
// units, while the DB cap is char_length(dispute_reason) <= 280
// code points (migration 20261218140000) and
// normalizeDisputeReason already caps by code points at send.
// A 200-emoji reason is legal in the DB but the input cut it at
// 140. Contract (lobby chat / safety pattern): cap by code
// points in onChange (IME composition left alone, capped on
// composition end), no maxLength attribute, both textareas.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { capCodePoints } from "../src/lib/invisible-controls.ts";
import {
  DISPUTE_REASON_MAX,
  normalizeDisputeReason,
} from "../src/lib/settlement-dispute.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const summary = readFileSync(
  path.join(root, "src/app/trips/[id]/summary/ClientPage.tsx"),
  "utf8",
);

test("both dispute textareas cap by code points, no maxLength", () => {
  assert.doesNotMatch(summary, /maxLength=\{DISPUTE_REASON_MAX\}/);
  const caps = summary.match(/capCodePoints\(/g) ?? [];
  // onChange + onCompositionEnd on each of the two textareas.
  assert.equal(caps.length, 4);
  assert.match(summary, /isComposing/);
});

test("280 code points of emoji survive input cap and normalizer", () => {
  assert.equal(DISPUTE_REASON_MAX, 280);
  // 200 emoji = 200 code points / 400 UTF-16 units: legal in
  // the DB, previously cut to 140 by maxLength.
  assert.equal(capCodePoints("😀".repeat(200), 280), "😀".repeat(200));
  assert.equal(normalizeDisputeReason("😀".repeat(200)), "😀".repeat(200));
  assert.equal(
    [...normalizeDisputeReason("😀".repeat(300))].length,
    280,
  );
});

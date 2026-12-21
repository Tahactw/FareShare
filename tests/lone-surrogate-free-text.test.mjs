// Regression (remy-work 2026-12-21): client free-text caps are
// UTF-16 (HTML maxLength, String.slice) while Postgres caps are
// char_length (code points). Pasting text with an emoji straddling
// the cap (chat 500, safety 2000, name 200, vehicle 60/30, dispute
// 280, rejection 500, resolution note 1000, destination 50) left a
// lone surrogate in state; JSON.stringify emits a lone-surrogate
// escape and Postgres rejects the whole insert/update (live probe:
// 22P02 "Unicode low surrogate must follow a high surrogate"), so
// retrying the same text never succeeded. Contract: both strip
// functions drop lone surrogates (paired emoji/ZWJ untouched), and
// the remaining UTF-16 slice sites cap by code points.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  capCodePoints,
  dropLoneSurrogates,
  stripInvisibleControls,
  stripInvisibleControlsMultiline,
} from "../src/lib/invisible-controls.ts";
import { sanitizeDestinationLabel } from "../src/lib/trip-share.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const lone = (s) =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
    s,
  );

test("strip functions drop lone surrogates, keep paired emoji", () => {
  // Exactly what maxLength=500 paste truncation produces.
  const pasted = ("a".repeat(499) + "😀").slice(0, 500);
  assert.equal(lone(pasted), true);
  assert.equal(stripInvisibleControls(pasted), "a".repeat(499));
  assert.equal(stripInvisibleControlsMultiline(pasted), "a".repeat(499));
  assert.equal(stripInvisibleControls("مرحبا 😀"), "مرحبا 😀");
  assert.equal(
    stripInvisibleControlsMultiline("👨‍👩‍👧\nتمام"),
    "👨‍👩‍👧\nتمام",
  );
  assert.equal(dropLoneSurrogates("\uDC00x\uD83D"), "x");
  assert.equal(dropLoneSurrogates("😀😀"), "😀😀");
});

test("capCodePoints caps by code points, never splits a pair", () => {
  assert.equal(capCodePoints("a".repeat(49) + "😀😀", 50), "a".repeat(49) + "😀");
  assert.equal(capCodePoints("شبرا", 50), "شبرا");
  assert.equal(lone(capCodePoints("😀".repeat(60), 50)), false);
});

test("destination label cap is code points and lone-surrogate free", () => {
  const label = sanitizeDestinationLabel("ح".repeat(49) + "😀😀", 50);
  assert.equal([...label].length, 50);
  assert.equal(lone(label), false);
  assert.equal(lone(sanitizeDestinationLabel("شبرا\uD83D", 50)), false);
});

test("remaining slice sites cap by code points without maxLength", () => {
  const commute = read("src/app/commute/new/page.tsx");
  assert.match(commute, /capCodePoints\(\s*event\.target\.value,\s*CUSTOM_DESTINATION_MAX,?\s*\)/);
  assert.doesNotMatch(commute, /maxLength=\{CUSTOM_DESTINATION_MAX\}/);
  const safety = read("src/components/AdminSafetyReports.tsx");
  assert.match(safety, /capCodePoints\(e\.target\.value, 1000\)/);
  assert.doesNotMatch(safety, /maxLength=\{1000\}/);
  assert.match(
    read("src/lib/push.ts"),
    /capCodePoints\(navigator\.userAgent, 300\)/,
  );
});

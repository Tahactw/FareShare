// Regression (remy-work 2026-12-21): the lobby chat input used
// HTML maxLength={500}, which counts UTF-16 units, while the DB
// cap is char_length(body) <= 500 code points (migration
// 20261209163000). A 300-emoji message is legal in the DB but the
// browser cut it at 250 emoji, and a paste straddling the cap
// left a lone surrogate silently dropped at send. Contract
// (safety-description pattern): cap by code points in onChange
// (IME composition left alone, capped on composition end), no
// maxLength attribute, and cap again at send as defense.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { capCodePoints } from "../src/lib/invisible-controls.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lobby = readFileSync(
  path.join(root, "src/app/trips/[id]/lobby/ClientPage.tsx"),
  "utf8",
);

test("lobby chat cap is code points in onChange, no maxLength", () => {
  assert.match(lobby, /capCodePoints\(event\.target\.value, 500\)/);
  assert.doesNotMatch(lobby, /maxLength=\{500\}/);
});

test("lobby chat caps on IME composition end", () => {
  assert.match(
    lobby,
    /onCompositionEnd=\{\(event\) =>\s*setDraft\(capCodePoints\(event\.currentTarget\.value, 500\)\)/,
  );
});

test("lobby chat send caps the cleaned body by code points", () => {
  assert.match(
    lobby,
    /const cleanBody = capCodePoints\(\s*stripInvisibleControls\(body\)\.trim\(\),\s*500,\s*\);/,
  );
});

test("500 code points of emoji survive the cap whole", () => {
  // 300 emoji = 300 code points / 600 UTF-16 units: legal in the
  // DB, previously cut to 250 by maxLength.
  assert.equal(capCodePoints("😀".repeat(300), 500), "😀".repeat(300));
  assert.equal([...capCodePoints("😀".repeat(600), 500)].length, 500);
  // ZWJ family is 5 code points (matching char_length), kept
  // whole when it fits under the cap.
  assert.equal(capCodePoints("👨‍👩‍👧".repeat(100), 500), "👨‍👩‍👧".repeat(100));
});

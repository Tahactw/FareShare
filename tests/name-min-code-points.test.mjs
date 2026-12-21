// Regression (pr-watch 2026-12-21): the full-name minimum
// («٣ حروف على الأقل») was checked with String.length (UTF-16
// units) while the 200-char maximum in the same functions counts
// code points (DB char_length). A two-glyph name such as two emoji
// is 4 UTF-16 units, so it passed the 3-character rule. Onboarding
// validateStep also judged the unstripped value while submit judges
// stripInvisibleControls(fullName): invisible controls counted
// toward the step maximum (199 letters + 2 zero-width spaces blocked
// as too long though the stored name is legal) and toward the step
// minimum (2 letters + invisibles passed the step, then submit
// rejected). Contract: every name min/max check counts code points
// of the stripped name.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const auth = read("src/app/auth/AuthClient.tsx");
const onboarding = read("src/app/onboarding/page.tsx");

test("auth signup name minimum counts code points, not UTF-16 units", () => {
  assert.match(auth, /\[\.\.\.cleanName\]\.length < 3/);
  assert.doesNotMatch(auth, /cleanName\.length < 3/);
});

test("onboarding submit name minimum counts code points", () => {
  assert.match(onboarding, /\[\.\.\.cleanName\]\.length < 3/);
  assert.doesNotMatch(onboarding, /cleanName\.length < 3/);
});

test("onboarding step validation judges the stripped name, min and max", () => {
  assert.match(
    onboarding,
    /const stepName = stripInvisibleControls\(fullName\)\.trim\(\);/,
  );
  assert.match(onboarding, /\[\.\.\.stepName\]\.length < 3/);
  assert.match(onboarding, /\[\.\.\.stepName\]\.length > 200/);
  assert.doesNotMatch(onboarding, /fullName\.trim\(\)\.length < 3/);
  assert.doesNotMatch(onboarding, /\[\.\.\.fullName\.trim\(\)\]\.length > 200/);
});

test("two emoji are two code points but four UTF-16 units", () => {
  assert.equal("😀😀".length, 4);
  assert.equal([..."😀😀"].length, 2);
});

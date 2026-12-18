// Issue #1003: profile-edit phone field isolation.
// The phone input lives in its own bordered surface card, separate from
// the faculty select, with its own label + privacy hint, LTR tel input
// semantics, and normalization/validation before save. PR #1032 put this
// on main; this contract locks it against regression.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const profile = readFileSync(
  new URL("../src/app/profile/page.tsx", import.meta.url),
  "utf8",
);

test("phone field is isolated in its own surface card with label and hint", () => {
  assert.match(
    profile,
    /rounded-\[20px\] border border-\[var\(--fs-border-subtle,var\(--fs-border\)\)\] bg-\[var\(--fs-surface-2,var\(--fs-surface-alt\)\)\] p-4">\s*<label htmlFor="edit-phone"/,
  );
  assert.match(profile, /id="edit-phone-hint"/);
  assert.match(profile, /aria-describedby="edit-phone-hint"/);
});

test("phone input keeps tel semantics and LTR direction", () => {
  const input = profile.match(/<input\s+id="edit-phone"[\s\S]*?\/>/)?.[0] ?? "";
  assert.match(input, /type="tel"/);
  assert.match(input, /inputMode="tel"/);
  assert.match(input, /autoComplete="tel"/);
  assert.match(input, /dir="ltr"/);
  assert.match(input, /value=\{editPhone\}/);
});

test("phone is normalized and validated before save, empty clears it", () => {
  assert.match(profile, /normalizeDigits\(editPhone\.trim\(\)\)/);
  assert.match(profile, /\/\^\\\+201\[0-9\]\{9\}\$\//);
  assert.match(profile, /phone_e164: normalizedPhone/);
});

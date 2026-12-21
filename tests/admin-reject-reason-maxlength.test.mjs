// The subscription reject-reason textarea must cap typing at the same
// 500 the confirm path enforces: normalizeRejectionReason trims and
// silently slices to 500 code points (DB CHECK char_length <= 500),
// so without an input cap a longer typed reason lost its tail silently
// and the driver saw truncated text. The cap is by code points in
// onChange (IME composition left alone, capped on composition end),
// NOT HTML maxLength: maxLength counts UTF-16 units and cut an
// emoji-heavy 500-code-point reason at 250. The sibling verifications
// reject input follows the same contract (full census in
// sibling-maxlength-code-points.test.mjs).
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcRoot = new URL("../src/", import.meta.url).pathname;
const subscriptions = readFileSync(
  join(srcRoot, "components/AdminDriverSubscriptions.tsx"),
  "utf8",
);
const verifications = readFileSync(
  join(srcRoot, "app/admin/verifications/page.tsx"),
  "utf8",
);

test("subscription reject textarea caps at the 500 confirm limit", () => {
  const textarea = subscriptions.match(
    /<textarea\s+id="admin-reject-reason"[\s\S]*?\/>/,
  );
  assert.ok(textarea, "admin-reject-reason textarea not found");
  assert.doesNotMatch(textarea[0], /maxLength=\{500\}/);
  assert.match(textarea[0], /capCodePoints\(event\.target\.value, 500\)/);
  assert.match(textarea[0], /onCompositionEnd/);
});

test("verifications reject input keeps the same 500 cap", () => {
  assert.doesNotMatch(verifications, /maxLength=\{500\}/);
  assert.match(verifications, /capCodePoints\(event\.target\.value, 500\)/);
});

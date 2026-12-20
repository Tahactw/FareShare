// The subscription reject-reason textarea must cap typing at the same
// 500 the confirm path enforces: normalizeRejectionReason trims and
// silently slices to 500 code points (DB CHECK char_length <= 500),
// so without maxLength a longer typed reason lost its tail silently
// and the driver saw truncated text. The sibling verifications reject
// input already caps at maxLength={500}. maxLength counts UTF-16
// units, so emoji-heavy text may stop slightly early — parity with
// the sibling, and never past the DB limit.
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
  assert.match(textarea[0], /maxLength=\{500\}/);
});

test("verifications reject input keeps the same 500 cap", () => {
  assert.match(verifications, /maxLength=\{500\}/);
});

// Issue #1283: preview-trip PIN/share-token must never persist in
// localStorage or survive sign-out. No reader of fareshare_preview_trip
// exists in src/ (the lobby preview fallback does not read the key), so
// stripping boarding_pin/share_token at the writers cannot break a
// current reader, and every sign-out path must clear the key so the
// next person on a shared device inherits nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const matches = read("src/app/matches/page.tsx");
const commuteNew = read("src/app/commute/new/page.tsx");
const profile = read("src/app/profile/page.tsx");
const authCallback = read("src/app/auth/callback/page.tsx");
const onboarding = read("src/app/onboarding/page.tsx");

test("savePreviewTrip strips boarding_pin/share_token before persisting", () => {
  const helper =
    matches.match(/function savePreviewTrip\([\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(helper, "savePreviewTrip helper must exist");
  assert.match(helper, /delete\s+\w+\.boarding_pin/);
  assert.match(helper, /delete\s+\w+\.share_token/);
  // The persisted value is the stripped copy, never the raw trip object.
  assert.doesNotMatch(helper, /JSON\.stringify\(trip\)/);
});

test("direct preview-trip writes carry no boarding_pin/share_token", () => {
  const writes = [
    ...commuteNew.matchAll(
      /localStorage\.setItem\(\s*'fareshare_preview_trip',\s*JSON\.stringify\(\{([\s\S]*?)\}\),\s*\);/g,
    ),
  ];
  assert.equal(writes.length, 2, "expected both commute/new preview writes");
  for (const [, persisted] of writes) {
    assert.doesNotMatch(persisted, /boarding_pin/);
    assert.doesNotMatch(persisted, /share_token/);
  }
});

test("every sign-out path clears fareshare_preview_trip", () => {
  const cases = [
    ["profile", profile],
    ["auth/callback", authCallback],
    ["onboarding", onboarding],
  ];
  for (const [name, source] of cases) {
    const signOuts = (source.match(/\.signOut\(\)/g) ?? []).length;
    const clears = (
      source.match(/removeItem\(["']fareshare_preview_trip["']\)/g) ?? []
    ).length;
    assert.ok(signOuts > 0, `${name}: expected a signOut call`);
    assert.ok(
      clears >= signOuts,
      `${name}: ${signOuts} signOut call(s) but only ${clears} preview-trip clear(s)`,
    );
  }
});

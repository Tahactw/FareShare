// Issue #1316: fareshare_campus_id is written in onboarding and
// commute/new and read in commute/new and driver/vehicles, but it was
// removed in exactly one place (profile sign-out). The auth/callback
// non-university rejection and both onboarding sign-out paths purged
// the other identity/preview hints yet left campus_id behind, so on a
// shared device the next signed-in user inherited the previous user's
// campus hint. Every sign-out path must purge the full identity/preview
// hint-key set. Issue #1320: fareshare_auth_redirect is a
// pending-redirect hint written before Google OAuth and consumed by
// the callback, but an abandoned attempt left it behind through
// profile/onboarding sign-out, so the next account on the device
// could be redirected to the previous user's destination. It is part
// of the sign-out purge set too.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const HINT_KEYS = [
  "fareshare_user_id",
  "fareshare_campus_id",
  "fareshare_user_email",
  "fareshare_auth_redirect",
  "fareshare_preview_trip",
  "fareshare_preview_intent",
  "fareshare_preview",
];

const SIGN_OUT_FILES = [
  ["profile", "src/app/profile/page.tsx"],
  ["auth/callback", "src/app/auth/callback/page.tsx"],
  ["onboarding", "src/app/onboarding/page.tsx"],
];

test("every sign-out path purges the full hint-key set", () => {
  for (const [name, path] of SIGN_OUT_FILES) {
    const source = read(path);
    const signOuts = (source.match(/\.signOut\(\)/g) ?? []).length;
    assert.ok(signOuts > 0, `${name}: expected a signOut call`);
    for (const key of HINT_KEYS) {
      const clears = (
        source.match(new RegExp(`removeItem\\(["']${key}["']\\)`, "g")) ?? []
      ).length;
      assert.ok(
        clears >= signOuts,
        `${name}: ${signOuts} signOut call(s) but only ${clears} clear(s) of ${key}`,
      );
    }
  }
});

test("signed-in campus hint read/write behavior is unchanged", () => {
  const onboarding = read("src/app/onboarding/page.tsx");
  const commuteNew = read("src/app/commute/new/page.tsx");
  assert.match(
    onboarding,
    /setItem\("fareshare_campus_id", campus\.id\)/,
    "onboarding must keep writing the campus hint for signed-in users",
  );
  assert.match(
    commuteNew,
    /readHint\('fareshare_campus_id'\)/,
    "commute/new must keep reading the campus hint for signed-in users",
  );
});

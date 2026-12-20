// Issue #1333: the commute form draft (fareshare_commute_draft in
// sessionStorage) holds the student's home destination and gender
// policy, is restored on /commute/new mount with no owner check, and
// survived every sign-out path — so on a shared device/tab the next
// account saw the previous student's home destination pre-filled.
// Every sign-out path must purge it from sessionStorage (its actual
// storage), while the guest-draft -> sign-in -> restore flow for the
// same person in the same tab stays intact: sign-out is the
// boundary, not sign-in.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const SIGN_OUT_FILES = [
  ["profile", "src/app/profile/page.tsx"],
  ["auth/callback", "src/app/auth/callback/page.tsx"],
  ["onboarding", "src/app/onboarding/page.tsx"],
];

test("every sign-out path purges the commute draft from sessionStorage", () => {
  for (const [name, path] of SIGN_OUT_FILES) {
    const source = read(path);
    const signOuts = (source.match(/\.signOut\(\)/g) ?? []).length;
    assert.ok(signOuts > 0, `${name}: expected a signOut call`);
    const clears = (
      source.match(
        /sessionStorage\.removeItem\(["']fareshare_commute_draft["']\)/g,
      ) ?? []
    ).length;
    assert.ok(
      clears >= signOuts,
      `${name}: ${signOuts} signOut call(s) but only ${clears} sessionStorage clear(s) of fareshare_commute_draft`,
    );
    assert.doesNotMatch(
      source,
      /localStorage\.removeItem\(["']fareshare_commute_draft["']\)/,
      `${name}: draft lives in sessionStorage; a localStorage clear would miss it`,
    );
  }
});

test("guest draft save/restore flow in commute/new is unchanged", () => {
  const commuteNew = read("src/app/commute/new/page.tsx");
  assert.match(
    commuteNew,
    /const DRAFT_STORAGE_KEY = 'fareshare_commute_draft';/,
    "commute/new must keep the exact draft key",
  );
  assert.match(
    commuteNew,
    /window\.sessionStorage\.getItem\(DRAFT_STORAGE_KEY\)/,
    "commute/new must keep restoring the draft on mount",
  );
  assert.match(
    commuteNew,
    /window\.sessionStorage\.setItem\(\s*DRAFT_STORAGE_KEY,/,
    "commute/new must keep saving the draft before sign-in",
  );
});

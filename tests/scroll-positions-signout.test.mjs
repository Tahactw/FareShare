// Issue #1343: SmoothScroll stores scroll offsets in sessionStorage
// under fs-scroll-positions, keyed by pathname + query string. Trip
// and lobby URLs carry trip IDs, so the surviving key set reveals
// which trip pages the previous account visited on a shared tab.
// Every sign-out / account-switch path must purge the key alongside
// fareshare_commute_draft (#1333). Purging storage alone is not
// enough on the soft-navigation paths (onboarding, auth callback):
// SmoothScroll stays mounted in the root shell and its in-memory
// map would re-persist the old route keys on the next scroll/click,
// so each purge site also dispatches the purge event SmoothScroll
// listens for to clear that map. Signed-in scroll restoration is
// untouched: sign-out is the boundary, not sign-in.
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

test("every sign-out path purges fs-scroll-positions from sessionStorage", () => {
  for (const [name, path] of SIGN_OUT_FILES) {
    const source = read(path);
    const signOuts = (source.match(/\.signOut\(\)/g) ?? []).length;
    assert.ok(signOuts > 0, `${name}: expected a signOut call`);
    const clears = (
      source.match(
        /sessionStorage\.removeItem\(["']fs-scroll-positions["']\)/g,
      ) ?? []
    ).length;
    assert.ok(
      clears >= signOuts,
      `${name}: ${signOuts} signOut call(s) but only ${clears} sessionStorage clear(s) of fs-scroll-positions`,
    );
    assert.doesNotMatch(
      source,
      /localStorage\.removeItem\(["']fs-scroll-positions["']\)/,
      `${name}: positions live in sessionStorage; a localStorage clear would miss them`,
    );
    const dispatches = (
      source.match(/fareshare:purge-scroll-positions/g) ?? []
    ).length;
    assert.ok(
      dispatches >= signOuts,
      `${name}: ${signOuts} signOut call(s) but only ${dispatches} purge-event dispatch(es) to clear SmoothScroll's in-memory map`,
    );
  }
});

test("SmoothScroll clears its in-memory map on the purge event", () => {
  const smoothScroll = read("src/components/SmoothScroll.tsx");
  assert.match(
    smoothScroll,
    /const STORAGE_KEY = "fs-scroll-positions";/,
    "SmoothScroll must keep the exact storage key",
  );
  assert.match(
    smoothScroll,
    /addEventListener\(\s*"fareshare:purge-scroll-positions"/,
    "SmoothScroll must listen for the sign-out purge event",
  );
  assert.match(
    smoothScroll,
    /positions\.clear\(\)/,
    "the purge handler must clear the in-memory positions map so it cannot re-persist old route keys",
  );
  assert.match(
    smoothScroll,
    /window\.sessionStorage\.setItem\(\s*STORAGE_KEY,/,
    "signed-in scroll saving must stay intact",
  );
});

// trips/mine settled+rated identity clear (pr-watch 2026-12-20):
// settledRatedIds is per-account truth (own settlements + own ratings)
// deciding whether a completed card is neutral or keeps the orange
// settle/rate prompt. The identity-invalidation callback cleared every
// other identity-scoped state but not this set, and the set is only
// recomputed when completed trips exist and all enhancement queries
// succeed — so after a cross-tab account switch the previous account's
// done-set could suppress the new account's settle/rate prompt.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/trips/mine/page.tsx", import.meta.url),
  "utf8",
);

test("identity invalidation clears settledRatedIds with the other account state", () => {
  const at = page.indexOf("useAuthIdentityInvalidation(() => {");
  assert.notEqual(at, -1, "missing invalidation callback");
  const body = page.slice(at, at + 700);
  assert.match(body, /setTrips\(\[\]\);/);
  assert.match(
    body,
    /setSettledRatedIds\(new Set\(\)\);/,
    "previous account's settled+rated set must not survive the switch",
  );
});

test("a load with no completed trips clears any stale settledRatedIds", () => {
  assert.match(
    page,
    /if \(completedIds\.length === 0\) \{\s*if \(!stale\(\) && !silentBlocked\(\)\) \{\s*setSettledRatedIds\(new Set\(\)\);\s*\}\s*\} else \{/,
    "zero completed trips must reset the set instead of keeping stale ids",
  );
});

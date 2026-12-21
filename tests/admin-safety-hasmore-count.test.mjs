// Admin safety hasMore exact-count derivation (remy-work
// 2026-12-21), residual of the admin hasMore census (#1582 fixed
// subscriptions; verifications/history already derive from exact
// counts). AdminSafetyReports kept hasMore as state: load() set it
// to (first FIFO page length >= 100) on EVERY load, including the
// 30s silent refresh. With 150 reports the admin load-mores to
// exhaustion (hasMore=false), then the silent refresh re-set it
// true because the first page is full again — a dead «حمّل اللي
// بعده» button returned every 30s and clicking fetched 0 rows.
// queueStats total was exact only for the actionable filter; the
// open/investigating/resolved/dismissed filters passed null, so
// total = loaded count and understated the queue past 100.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const safety = readFileSync(
  new URL("../src/components/AdminSafetyReports.tsx", import.meta.url),
  "utf8",
);

test("load fetches an exact head count for the current filter", () => {
  const load = safety.slice(
    safety.indexOf("const load = useCallback"),
    safety.indexOf("async function loadMore()"),
  );
  assert.match(load, /filterCountResult/);
  assert.match(
    load,
    /\.select\("id", \{ count: "exact", head: true \}\)\s*\.in\("status", statuses\)/,
  );
  assert.match(load, /setFilterCount\(/);
});

test("hasMore derives from exact count vs loaded rows, state is fallback", () => {
  assert.match(
    safety,
    /hasMore=\{\s*filterCount !== null \? filterCount > rows\.length : hasMorePage\s*\}/,
  );
});

test("queueStats total is the exact filter count for every filter", () => {
  assert.match(safety, /queueStats\(rows, filterCount\)/);
  assert.doesNotMatch(
    safety,
    /queueStats\(rows, filter === "actionable" \? openCount : null\)/,
  );
});

test("filter switch and identity invalidation clear the stale count", () => {
  assert.ok(
    (safety.match(/setFilterCount\(null\)/g) ?? []).length >= 2,
    "invalidation + filter switch clear filterCount",
  );
});

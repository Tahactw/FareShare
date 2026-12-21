// Admin safety FIFO cursor + subscriptions hasMore (pr-watch
// 2026-12-21, queued audit 09:29): AdminSafetyReports merges the
// FIFO page (oldest 100) with the urgent stream (oldest 100
// SOS/high/critical) into one asc rows array, but loadMore cursored
// from rows[rows.length - 1] — the merged tail. A recent SOS beyond
// the FIFO page became the tail, so load-more fetched only reports
// after that SOS and every middle report between the FIFO tail and
// the SOS was unreachable. The cursor must track the FIFO stream
// alone (filter-tagged, never regressed by a silent refresh).
// Sibling: AdminDriverSubscriptions hasMore compared totalWaiting
// (proof + cancellation exact counts) against rows.length, which
// includes up to 100 disputed-refund rows, hiding load-more while
// waiting rows remained unloaded; queueStats had the same mix.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const safety = readFileSync(
  new URL("../src/components/AdminSafetyReports.tsx", import.meta.url),
  "utf8",
);
const subscriptions = readFileSync(
  new URL("../src/components/AdminDriverSubscriptions.tsx", import.meta.url),
  "utf8",
);

test("safety loadMore cursors from the FIFO stream, not the merged tail", () => {
  assert.doesNotMatch(safety, /const cursor = rows\[rows\.length - 1\]/);
  assert.match(safety, /fifoCursorRef/);
  const loadMore = safety.slice(safety.indexOf("async function loadMore()"));
  assert.match(loadMore, /fifoCursorRef\.current/);
  // A cursor from another filter view (asc vs desc closed views)
  // must never page the current view.
  assert.match(loadMore, /cursor\.filter !== filterRef\.current/);
  // Each fetched page advances the FIFO cursor to its own tail.
  assert.match(loadMore, /fifoCursorRef\.current = \{/);
});

test("safety load seeds the FIFO cursor without regressing it on refresh", () => {
  const load = safety.slice(
    safety.indexOf("const load = useCallback"),
    safety.indexOf("async function loadMore()"),
  );
  assert.match(load, /fifoReports\[fifoReports\.length - 1\]/);
  // Silent refresh keeps an advanced cursor for the same filter.
  assert.match(load, /!silent \|\|/);
  // Identity invalidation and the filter switch clear it.
  assert.ok(
    (safety.match(/fifoCursorRef\.current = null/g) ?? []).length >= 2,
    "invalidation + filter switch clear the FIFO cursor",
  );
});

test("subscriptions hasMore/stats count waiting rows only, not disputed", () => {
  assert.doesNotMatch(
    subscriptions,
    /totalWaiting > rows\.length/,
  );
  assert.match(subscriptions, /loadedWaiting/);
  assert.match(
    subscriptions,
    /hasMore=\{totalWaiting !== null && totalWaiting > loadedWaiting\}/,
  );
  assert.doesNotMatch(subscriptions, /queueStats\(rows, totalWaiting\)/);
});

// Driver subscription history loadMore keyset guard (pr-watch
// 2026-12-21): history was the app's only OFFSET pagination
// (fetchPage(rows.length)). A new subscription cycle inserted
// while loadMore was in flight (or between pages, with the focus
// silent-refresh merging it into rows) shifted every offset: the
// fetched page duplicated the boundary row (deduped on merge) and
// the next offset jumped permanently over the far-boundary row,
// so one payment cycle could never be reached until remount. The
// stale exact count also overwrote a fresher refresh total, and a
// rejected fetch left loadingMore true forever (button stuck
// disabled, no error). loadMore now pages by keyset cursor on
// (created_at, id) desc — the admin queues' cursorFilter — only
// applies its count when no loadFirst ran since the click, guards
// double-click synchronously, and always clears loadingMore.
// mergeHistoryRows sorts (created_at desc, id desc) so the cursor
// row (last loaded) is deterministic under equal timestamps.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { mergeHistoryRows } from "../src/lib/subscription-history.ts";

const component = readFileSync(
  new URL("../src/components/DriverSubscriptionHistory.tsx", import.meta.url),
  "utf8",
);

function loadMoreBody(src) {
  const at = src.indexOf("async function loadMore()");
  assert.notEqual(at, -1, "missing loadMore");
  const end = src.indexOf("\n  }", at);
  assert.notEqual(end, -1, "unterminated loadMore");
  return src.slice(at, end);
}

test("loadMore pages by keyset cursor, never by row-count offset", () => {
  const body = loadMoreBody(component);
  assert.match(body, /cursorFilter\(cursor, "desc"\)/);
  assert.ok(
    !component.includes("fetchPage(rows.length)"),
    "offset pagination must be gone",
  );
  assert.ok(
    !/\.range\(from,/.test(component),
    "no offset .range(from, ...) remains",
  );
});

test("loadMore count applies only when no refresh ran since click", () => {
  const body = loadMoreBody(component);
  assert.match(body, /const seqAtClick = loadSeqRef\.current;/);
  assert.match(
    body,
    /if \(seqAtClick === loadSeqRef\.current\) \{\s*setTotal\(/,
  );
});

test("loadMore rejection surfaces error and always clears loading", () => {
  const body = loadMoreBody(component);
  assert.match(body, /try \{/);
  assert.match(body, /catch \{/);
  assert.match(body, /finally \{/);
  assert.match(
    body,
    /if \(seq === loadMoreSeqRef\.current\) \{\s*loadingMoreRef\.current = false;\s*setLoadingMore\(false\);/,
  );
  // Synchronous double-click guard (state alone is async).
  assert.match(body, /if \(loadingMoreRef\.current\) return;/);
});

test("mergeHistoryRows tie-breaks equal timestamps by id desc", () => {
  const at = "2026-12-01T00:00:00Z";
  const merged = mergeHistoryRows(
    [{ id: "aaa", created_at: at }],
    [
      { id: "bbb", created_at: at },
      { id: "ccc", created_at: at },
    ],
  );
  assert.deepEqual(
    merged.map((r) => r.id),
    ["ccc", "bbb", "aaa"],
  );
});

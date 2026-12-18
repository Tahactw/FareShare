// Regression coverage for admin queue helpers (issue #946).
import test from "node:test";
import assert from "node:assert/strict";

import {
  cursorFilter,
  formatQueueAge,
  matchesQueueSearch,
  mergeQueueRows,
  refreshQueueRows,
  queueStats,
} from "../src/lib/admin-queue.ts";

const row = (id, created_at) => ({ id, created_at });

test("mergeQueueRows: >100 items paginate with no duplicates or drops", () => {
  // 250 rows, many sharing timestamps (cursor tiebreak by id matters).
  const all = Array.from({ length: 250 }, (_, i) =>
    row(`id-${String(i).padStart(3, "0")}`, `2026-12-17T10:${String(Math.floor(i / 10)).padStart(2, "0")}:00Z`),
  );
  let loaded = mergeQueueRows([], all.slice(0, 100));
  loaded = mergeQueueRows(loaded, all.slice(100, 200));
  // Silent refresh re-delivers the first page: still no duplicates.
  loaded = mergeQueueRows(loaded, all.slice(0, 100));
  loaded = mergeQueueRows(loaded, all.slice(200));
  assert.equal(loaded.length, 250);
  assert.deepEqual(
    loaded.map((r) => r.id),
    all.map((r) => r.id),
    "FIFO order stable",
  );
});

test("cursorFilter: keyset on (created_at, id), both directions", () => {
  const cursor = row("abc", "2026-12-17T10:00:00Z");
  assert.equal(
    cursorFilter(cursor),
    "created_at.gt.2026-12-17T10:00:00Z,and(created_at.eq.2026-12-17T10:00:00Z,id.gt.abc)",
  );
  assert.match(cursorFilter(cursor, "desc"), /created_at\.lt\./);
});

test("queueStats: oldest age and >24h count", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const rows = [
    row("a", "2026-12-16T12:00:00Z"), // 48h
    row("b", "2026-12-17T11:00:00Z"), // 25h
    row("c", "2026-12-18T11:00:00Z"), // 1h
  ];
  const stats = queueStats(rows, 300, now);
  assert.equal(stats.total, 300);
  assert.equal(stats.loaded, 3);
  assert.equal(stats.oldestAgeMs, 48 * 3600_000);
  assert.equal(stats.loadedOlderThan24h, 2);
  assert.equal(queueStats([], null, now).oldestAgeMs, null);
});

test("formatQueueAge and search", () => {
  assert.equal(formatQueueAge(30_000), "دلوقتي");
  assert.equal(formatQueueAge(3 * 3600_000), "من ٣ ساعة");
  assert.equal(formatQueueAge(26 * 3600_000), "من يوم");
  assert.equal(formatQueueAge(50 * 3600_000), "من ٢ يوم");
  assert.equal(matchesQueueSearch("ahmed", ["Ahmed Samy", null]), true);
  assert.equal(matchesQueueSearch("xyz", ["Ahmed"]), false);
  assert.equal(matchesQueueSearch("  ", ["Ahmed"]), true);
});

test("refreshQueueRows: exhaustive fresh page prunes resolved ghosts", () => {
  const cancel = { ...row("c1", "2026-12-18T10:00:00Z"), status: "cancel_requested" };
  const proof = { ...row("p1", "2026-12-18T11:00:00Z"), status: "proof_submitted" };
  const freshProof = { ...proof };
  const out = refreshQueueRows([cancel, proof], [
    { fresh: [freshProof], inStream: (r) => r.status === "proof_submitted" },
    { fresh: [], inStream: (r) => r.status === "cancel_requested" },
  ]);
  assert.deepEqual(out.map((r) => r.id), ["p1"], "ghost cancellation pruned");
});

test("refreshQueueRows: full page prunes bounded ghosts, keeps cursor rows", () => {
  const fresh = Array.from({ length: 100 }, (_, i) =>
    row(`f-${String(i).padStart(3, "0")}`, `2026-12-18T10:${String(i % 60).padStart(2, "0")}:00Z`),
  ).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const ghost = row("ghost", "2026-12-18T09:00:00Z"); // before fresh page
  const cursor = row("cursor", "2026-12-18T12:00:00Z"); // beyond fresh page
  const out = refreshQueueRows([ghost, cursor, ...fresh], [
    { fresh, inStream: () => true },
  ]);
  assert.equal(out.some((r) => r.id === "ghost"), false);
  assert.equal(out.some((r) => r.id === "cursor"), true);
  assert.equal(out.length, 101);
});

test("refreshQueueRows: desc mirror + pruneBounded false keeps full-page rows", () => {
  const fresh = Array.from({ length: 100 }, (_, i) =>
    row(`d-${String(i).padStart(3, "0")}`, `2026-12-18T${String(23 - Math.floor(i / 5)).padStart(2, "0")}:00:00Z`),
  );
  const ghost = row("ghost", "2026-12-19T00:00:00Z"); // newer than desc page
  const cursor = row("cursor", "2026-12-17T00:00:00Z"); // older, cursor-loaded
  const out = refreshQueueRows(
    [ghost, cursor],
    [{ fresh, direction: "desc", inStream: () => true }],
    "desc",
  );
  assert.equal(out.some((r) => r.id === "ghost"), false);
  assert.equal(out.some((r) => r.id === "cursor"), true);

  const kept = refreshQueueRows([ghost], [
    { fresh, inStream: () => true, pruneBounded: false },
  ]);
  assert.equal(kept.some((r) => r.id === "ghost"), true);
  const pruned = refreshQueueRows([ghost], [
    { fresh: [], inStream: () => true, pruneBounded: false },
  ]);
  assert.equal(pruned.length, 0, "exhaustive page still prunes");
});

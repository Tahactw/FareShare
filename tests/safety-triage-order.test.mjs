// SOS FIFO burial: urgent safety reports surface first in actionable
// admin views without breaking FIFO fetch/merge/cursor internals.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  isUrgentSafetyReport,
  mergeQueueRows,
  refreshQueueRows,
  sortSafetyTriageRows,
} from "../src/lib/admin-queue.ts";

const row = (id, created_at, category = "other", severity = "low", status = "open") =>
  ({ id, created_at, category, severity, status });

test("isUrgentSafetyReport: SOS or high/critical only", () => {
  assert.equal(isUrgentSafetyReport(row("a", "t", "sos", "low")), true);
  assert.equal(isUrgentSafetyReport(row("b", "t", "other", "high")), true);
  assert.equal(isUrgentSafetyReport(row("c", "t", "other", "critical")), true);
  assert.equal(isUrgentSafetyReport(row("d", "t", "other", "medium")), false);
  assert.equal(isUrgentSafetyReport(row("e", "t", "data_request", "low")), false);
});

test("sortSafetyTriageRows: new SOS jumps 100 older low reports, FIFO within groups", () => {
  const lows = Array.from({ length: 100 }, (_, i) =>
    row(`low-${String(i).padStart(3, "0")}`, `2026-12-19T10:${String(i % 60).padStart(2, "0")}:00Z`),
  );
  const sos = row("sos-new", "2026-12-20T06:00:00Z", "sos", "critical");
  const high = row("high-old", "2026-12-18T09:00:00Z", "harassment", "high");
  const sorted = sortSafetyTriageRows([...lows, sos, high]);
  assert.deepEqual(sorted.slice(0, 2).map((r) => r.id), ["high-old", "sos-new"]);
  assert.equal(sorted.length, 102);
  assert.deepEqual(
    sorted.slice(2).map((r) => r.id),
    [...lows].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).map((r) => r.id),
  );
});

test("merge + refresh: urgent stream dedupes and prunes resolved ghosts only", () => {
  const fifo = [row("a", "2026-12-19T00:00:00Z"), row("b", "2026-12-19T01:00:00Z")];
  const urgent = [row("sos", "2026-12-20T00:00:00Z", "sos", "critical")];
  const loaded = mergeQueueRows([], [...fifo, ...urgent, ...urgent]);
  assert.deepEqual(loaded.map((r) => r.id), ["a", "b", "sos"]);
  // Silent refresh: SOS resolved elsewhere, urgent page now exhaustive
  // empty -> ghost pruned; non-urgent FIFO rows untouched.
  const refreshed = refreshQueueRows(loaded, [
    { fresh: fifo, inStream: (r) => r.status === "open" },
    {
      fresh: [],
      inStream: (r) => r.status === "open" && isUrgentSafetyReport(r),
      pruneBounded: false,
    },
  ]);
  assert.deepEqual(refreshed.map((r) => r.id), ["a", "b"]);
});

test("AdminSafetyReports wires urgent stream + triage display sort", () => {
  const src = readFileSync("src/components/AdminSafetyReports.tsx", "utf8");
  assert.match(src, /category\.eq\.sos,severity\.in\.\(high,critical\)/);
  assert.match(src, /sortSafetyTriageRows\(searchedRows\)/);
  assert.match(src, /pruneBounded: false/);
  assert.match(src, /الحالات الطارئة/);
});

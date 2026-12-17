// Regression coverage for optimistic lobby chat (issue #938).
// Pure client rules only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  confirmMessage,
  markOptimistic,
  mergeOptimisticMessages,
  pruneConfirmedOptimistic,
  removeOptimistic,
} from "../src/lib/optimistic-messages.ts";

function entry(id, seq, status = "pending") {
  return {
    id,
    trip_id: "trip-1",
    sender_id: "user-1",
    message_type: "text",
    body: `msg-${id}`,
    created_at: "2026-12-18T00:00:00.000Z",
    status,
    errorText: null,
    seq,
  };
}

test("optimistic bubbles follow server messages in send order", () => {
  const merged = mergeOptimisticMessages(
    [{ id: "srv-1" }],
    [entry("b", 2), entry("a", 1)],
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ["srv-1", "a", "b"],
  );
});

test("poll arriving before insert resolves does not duplicate", () => {
  const merged = mergeOptimisticMessages(
    [{ id: "srv-1" }, { id: "a" }],
    [entry("a", 1)],
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ["srv-1", "a"],
  );
});

test("prune drops confirmed entries, keeps pending and failed", () => {
  const kept = pruneConfirmedOptimistic(
    [entry("a", 1), entry("b", 2, "failed"), entry("c", 3)],
    [{ id: "a" }],
  );
  assert.deepEqual(
    kept.map((m) => m.id),
    ["b", "c"],
  );
});

test("confirm appends once and dedupes against the poll", () => {
  assert.deepEqual(
    confirmMessage([{ id: "srv-1" }], { id: "a" }).map((m) => m.id),
    ["srv-1", "a"],
  );
  assert.deepEqual(
    confirmMessage([{ id: "a" }], { id: "a" }).map((m) => m.id),
    ["a"],
  );
});

test("mark and remove touch only the targeted entry", () => {
  const failed = markOptimistic([entry("a", 1), entry("b", 2)], "a", "failed", "x");
  assert.equal(failed[0].status, "failed");
  assert.equal(failed[0].errorText, "x");
  assert.equal(failed[1].status, "pending");
  assert.deepEqual(
    removeOptimistic(failed, "a").map((m) => m.id),
    ["b"],
  );
});

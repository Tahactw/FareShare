// Regression coverage for the toast queue rules (issue #936).
import test from "node:test";
import assert from "node:assert/strict";

import {
  enqueueToast,
  dismissToast,
  toastDurationMs,
  TOAST_QUEUE_MAX,
  TOAST_DEFAULT_MS,
} from "../src/lib/toast-queue.ts";

const item = (id, message = `m${id}`, kind = "success") => ({ id, kind, message });

test("one visible + FIFO queue order preserved", () => {
  let q = [];
  q = enqueueToast(q, item(1));
  q = enqueueToast(q, item(2));
  assert.deepEqual(q.map((t) => t.id), [1, 2]);
  q = dismissToast(q, 1);
  assert.deepEqual(q.map((t) => t.id), [2]);
});

test("identical consecutive message is deduped", () => {
  let q = enqueueToast([], item(1, "اتحفظ"));
  q = enqueueToast(q, item(2, "اتحفظ"));
  assert.equal(q.length, 1);
  // Same text, different kind is a different toast.
  q = enqueueToast(q, item(3, "اتحفظ", "error"));
  assert.equal(q.length, 2);
});

test("queue is capped, oldest waiting drops", () => {
  let q = [];
  for (let i = 1; i <= TOAST_QUEUE_MAX + 2; i++) q = enqueueToast(q, item(i));
  assert.equal(q.length, TOAST_QUEUE_MAX);
  assert.equal(q[q.length - 1].id, TOAST_QUEUE_MAX + 2);
});

test("duration: default floor, grows with length, capped", () => {
  assert.equal(toastDurationMs("تمام"), TOAST_DEFAULT_MS);
  assert.ok(toastDurationMs("x".repeat(120)) > TOAST_DEFAULT_MS);
  assert.equal(toastDurationMs("x".repeat(1000)), 9000);
});

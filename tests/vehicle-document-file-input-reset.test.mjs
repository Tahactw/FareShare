// Driver document file input (pr-watch 2026-12-21): handleDocumentSelected
// was the only upload handler that did not reset input.value
// unconditionally — the !userId early return never reset, and the finally
// reset was stale-gated with setUploadingType, so an identity switch
// mid-upload (or a pick before userId resolved) kept the value and
// re-picking the same licence/vehicle document fired no change event:
// a dead upload button with no feedback. Every other upload site resets
// unconditionally at pick time (profile avatar/student ID, onboarding ID,
// admin refund proof, subscription proof).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const vehicles = readFileSync(
  new URL("../src/app/driver/vehicles/page.tsx", import.meta.url),
  "utf8",
);

test("document input resets value before any early return", () => {
  const handlerAt = vehicles.indexOf("async function handleDocumentSelected(");
  assert.notEqual(handlerAt, -1);
  const handler = vehicles.slice(handlerAt, handlerAt + 1600);
  const captureAt = handler.indexOf("const file = input.files?.[0];");
  const resetAt = handler.indexOf('input.value = "";');
  const earlyReturnAt = handler.indexOf("if (!file || !userId) return;");
  const lockAt = handler.indexOf("if (actionLockRef.current)");
  assert.notEqual(captureAt, -1);
  assert.notEqual(resetAt, -1, "input value must reset unconditionally");
  assert.notEqual(earlyReturnAt, -1);
  assert.ok(captureAt < resetAt, "file is captured before the reset");
  assert.ok(
    resetAt < earlyReturnAt,
    "reset precedes the !userId early return",
  );
  assert.ok(resetAt < lockAt, "reset precedes the action-lock return");
});

test("no stale-gated reset remains in the handler finally", () => {
  const handlerAt = vehicles.indexOf("async function handleDocumentSelected(");
  const handler = vehicles.slice(handlerAt, handlerAt + 12000);
  const finallyAt = handler.indexOf("} finally {");
  assert.notEqual(finallyAt, -1);
  const finallyBlock = handler.slice(finallyAt, finallyAt + 220);
  assert.match(finallyBlock, /if \(!stale\(\)\) setUploadingType\(null\);/);
  assert.doesNotMatch(
    finallyBlock,
    /input\.value/,
    "finally must not carry the (stale-gated) reset anymore",
  );
  // Exactly one reset in the whole handler: the unconditional one.
  const resets = handler.match(/input\.value = "";/g) ?? [];
  assert.equal(resets.length, 1);
});

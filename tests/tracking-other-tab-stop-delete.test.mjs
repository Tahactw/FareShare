// Other-tab stop position-delete failure surfacing (pr-watch 2026-12-21).
//
// requestStopFromOtherTab is the stop button for when the owner tab is
// frozen/dead: it signals the owner and deletes the trip_live_positions
// row itself so the position is wiped even if the owner never responds.
// But it discarded the delete result (.then(() => undefined)), so a
// failed delete (offline, expired session/RLS, transient) reported
// nothing: the claim expired, this tab flipped back to the start CTA,
// and the driver believed sharing had stopped while their exact last
// position stayed readable by trip members until the 15-minute
// stale-hide — breaking the «أول ما تقفل المشاركة موقعك بيتمسح»
// promise. The sibling explicit-stop path (stopSharing) already
// checks deleteError, retries once, and arms pendingDeleteCutoffRef +
// deleteFailed + error copy so the existing retryDelete button works;
// this path must mirror it (generation-guarded so a failure landing
// after a restart in this tab writes nothing).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tracking = readFileSync(
  path.join(root, "src/components/TripLiveTracking.tsx"),
  "utf8",
);

function handlerBody() {
  const start = tracking.indexOf("const requestStopFromOtherTab");
  assert.notEqual(start, -1, "requestStopFromOtherTab not found");
  const rest = tracking.slice(start);
  const next = rest.indexOf("\n  const retryDelete", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

test("other-tab stop checks the position-delete error instead of discarding it", () => {
  const body = handlerBody();
  assert.doesNotMatch(
    body,
    /\.then\(\(\) => undefined\)/,
    "delete result must not be discarded",
  );
  // Since the 0-row proof fix the delete runs through the shared
  // deletePositionRowProven helper, which returns the failure (error
  // or unproven 0-row) instead of a bare PostgREST result.
  assert.match(body, /let deleteError = await deletePositionRowProven\(cutoff\);/);
  assert.match(
    body,
    /if \(deleteError\) deleteError = await deletePositionRowProven\(cutoff\);/,
    "retries once like stopSharing",
  );
});

test("other-tab stop delete failure arms the existing retry UI", () => {
  const body = handlerBody();
  assert.match(body, /pendingDeleteCutoffRef\.current = cutoff;/);
  assert.match(body, /setDeleteFailed\(true\);/);
  assert.match(
    body,
    /قفلنا المشاركة من عندك، بس لسه مش متأكدين إن موقعك اتمسح من السيرفر/,
    "same error copy as the explicit-stop path",
  );
  assert.match(
    body,
    /generation === generationRef\.current/,
    "failure landing after a restart in this tab writes nothing",
  );
});

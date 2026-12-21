// Stop-sharing position-delete 0-row proof (pr-watch 2026-12-21).
//
// The three reporting delete paths (stopSharing, requestStopFromOtherTab,
// retryDelete) checked only { error } from the trip_live_positions
// delete. PostgREST returns error=null when a delete matches 0 rows —
// which happens both when the row is already gone AND when the RLS
// delete policy (user_id = current_auth_user_id()) fails because the
// session expired / the account switched. In the second case the
// driver's exact last position stayed member-readable until the
// 15-minute stale-hide while the UI claimed sharing had stopped (and
// retryDelete cleared deleteFailed). PR #1503 fixed the discarded
// error; this is the 0-row residual, same class as the notifications
// mark-read proof (#1507).
//
// Fix shape (mirrors the profile unblock oracle): delete with
// .select('trip_id') as proof; 0 rows triggers an oracle re-read
// (own row is always SELECT-visible to the sharing creator, no
// freshness/status condition on that branch) plus a live-session
// split — oracle empty + session still the driver means genuinely
// already gone; oracle row present, oracle error, or a dead/switched
// session means deletion is unproven and the existing
// pendingDeleteCutoffRef/deleteFailed/error copy must arm.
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

function sliceBetween(startMarker, endMarker) {
  const start = tracking.indexOf(startMarker);
  assert.notEqual(start, -1, `${startMarker} not found`);
  const rest = tracking.slice(start);
  const next = rest.indexOf(endMarker, 1);
  return next === -1 ? rest : rest.slice(0, next);
}

test("shared proven-delete helper selects deleted rows as proof", () => {
  const helper = sliceBetween(
    "const deletePositionRowProven",
    "\n  const stopSharing",
  );
  assert.match(
    helper,
    /\.delete\(\)[\s\S]*?\.select\('trip_id'\)/,
    "delete must return deleted rows, not trust a null error",
  );
  assert.match(
    helper,
    /deleted\.length > 0|data\.length > 0|rows\.length > 0/,
    ">=1 deleted row is the proof of deletion",
  );
});

test("0-row delete is split by oracle re-read + live-session check", () => {
  const helper = sliceBetween(
    "const deletePositionRowProven",
    "\n  const stopSharing",
  );
  // Oracle re-read of the same scoped row, cutoff-filtered so a
  // restarted session's newer row is never mistaken for the old one.
  assert.match(helper, /\.from\('trip_live_positions'\)\s*\n\s*\.select\('trip_id'\)/);
  assert.match(helper, /\.lte\('updated_at', cutoff\)/);
  assert.match(
    helper,
    /getLiveSessionUserId\(\)/,
    "dead/switched session must not read as already-gone",
  );
  assert.match(
    helper,
    /liveSessionUserId === currentUserId|sessionUserId === currentUserId/,
    "already-gone only when the live session is still the driver",
  );
});

test("all three reporting paths use the proven delete", () => {
  const stop = sliceBetween("const stopSharing", "\n  // Leaving the lobby");
  assert.match(stop, /deletePositionRowProven\(cutoff\)/);
  const otherTab = sliceBetween(
    "const requestStopFromOtherTab",
    "\n  const retryDelete",
  );
  assert.match(otherTab, /deletePositionRowProven\(cutoff\)/);
  const retry = sliceBetween("const retryDelete", "\n  const startSharing");
  assert.match(retry, /deletePositionRowProven\(cutoff\)/);
  // No reporting path may go back to trusting a bare delete error.
  for (const [name, body] of [
    ["stopSharing", stop],
    ["requestStopFromOtherTab", otherTab],
    ["retryDelete", retry],
  ]) {
    assert.doesNotMatch(
      body,
      /\.from\('trip_live_positions'\)\s*\n\s*\.delete\(\)/,
      `${name} must not issue its own unproven delete`,
    );
  }
});

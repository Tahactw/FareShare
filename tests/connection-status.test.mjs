// Regression coverage for the connection-status bar state machine (#941).
// Pure transitions: no DOM, no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  nextConnectionState,
  OFFLINE_DEBOUNCE_MS,
  BACK_MESSAGE_MS,
} from "../src/lib/connection-status.ts";

test("first load online never flashes the bar", () => {
  assert.equal(nextConnectionState("hidden", "initial-online"), "hidden");
  // A stray online event while hidden must not announce a return.
  assert.equal(nextConnectionState("hidden", "went-online"), "hidden");
});

test("first load offline shows the offline bar", () => {
  assert.equal(nextConnectionState("hidden", "initial-offline"), "offline");
});

test("drop shows offline, return swaps to back, then it expires", () => {
  let s = nextConnectionState("hidden", "went-offline");
  assert.equal(s, "offline");
  s = nextConnectionState(s, "went-online");
  assert.equal(s, "back");
  s = nextConnectionState(s, "back-expired");
  assert.equal(s, "hidden");
});

test("dropping again during the back message returns to offline", () => {
  assert.equal(nextConnectionState("back", "went-offline"), "offline");
  // Repeated online events keep the back message (timer resets in UI).
  assert.equal(nextConnectionState("back", "went-online"), "back");
});

test("back expiry never hides a real offline bar", () => {
  assert.equal(nextConnectionState("offline", "back-expired"), "offline");
  assert.equal(nextConnectionState("hidden", "back-expired"), "hidden");
});

test("timing stays calm but responsive", () => {
  assert.ok(OFFLINE_DEBOUNCE_MS > 0 && OFFLINE_DEBOUNCE_MS < 1000);
  assert.ok(BACK_MESSAGE_MS >= 2000 && BACK_MESSAGE_MS <= 5000);
});

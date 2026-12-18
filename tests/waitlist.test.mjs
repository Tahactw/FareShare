// Issue #957: 90s offer countdown rendering.
import test from "node:test";
import assert from "node:assert/strict";
import { offerSecondsLeft, WAITLIST_HOLD_SECONDS } from "../src/lib/waitlist.ts";

const NOW = Date.parse("2026-12-18T10:00:00+02:00");

test("countdown counts down from the 90s hold and floors at zero", () => {
  assert.equal(WAITLIST_HOLD_SECONDS, 90);
  assert.equal(offerSecondsLeft(new Date(NOW + 90_000).toISOString(), NOW), 90);
  assert.equal(offerSecondsLeft(new Date(NOW + 1_500).toISOString(), NOW), 2);
  assert.equal(offerSecondsLeft(new Date(NOW - 1).toISOString(), NOW), 0);
  assert.equal(offerSecondsLeft(null, NOW), 0);
  assert.equal(offerSecondsLeft("not-a-date", NOW), 0);
});

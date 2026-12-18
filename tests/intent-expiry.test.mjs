// Issue #955 boundary tests for intent expiry (mirrors server rule).
import test from "node:test";
import assert from "node:assert/strict";
import { isIntentExpired } from "../src/lib/intent-expiry.ts";

const NOW = Date.parse("2026-12-18T10:00:00+02:00");
const iso = (ms) => new Date(ms).toISOString();

test("expiry exactly at the boundary is expired, 1ms before is not", () => {
  assert.equal(isIntentExpired({ expiresAt: iso(NOW), departureWindowEnd: iso(NOW + 3600e3) }, NOW), true);
  assert.equal(isIntentExpired({ expiresAt: iso(NOW + 1), departureWindowEnd: iso(NOW + 3600e3) }, NOW), false);
});

test("earlier of expires_at and window end wins", () => {
  // expires_at is window_end+2h in production; window end passing kills it.
  assert.equal(isIntentExpired({ expiresAt: iso(NOW + 2 * 3600e3), departureWindowEnd: iso(NOW - 1) }, NOW), true);
  assert.equal(isIntentExpired({ expiresAt: iso(NOW - 1), departureWindowEnd: iso(NOW + 3600e3) }, NOW), true);
  assert.equal(isIntentExpired({ expiresAt: null, departureWindowEnd: iso(NOW + 60e3) }, NOW), false);
  assert.equal(isIntentExpired({ expiresAt: null, departureWindowEnd: null }, NOW), false);
});

// Regression coverage for the safe haptics helper (issue #817).
// Pure client rule: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import { haptic, HAPTIC_PATTERNS } from "../src/lib/haptics.ts";

function withNavigator(value, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, "navigator");
  const previous = globalThis.navigator;
  if (value === undefined) {
    delete globalThis.navigator;
  } else {
    Object.defineProperty(globalThis, "navigator", {
      value,
      configurable: true,
    });
  }
  try {
    fn();
  } finally {
    if (had) {
      Object.defineProperty(globalThis, "navigator", {
        value: previous,
        configurable: true,
      });
    } else {
      delete globalThis.navigator;
    }
  }
}

test("patterns are short, distinct, and keep the landing tap at 12ms", () => {
  assert.equal(HAPTIC_PATTERNS.tap, 12);
  const seen = new Set();
  for (const [kind, pattern] of Object.entries(HAPTIC_PATTERNS)) {
    const key = JSON.stringify(pattern);
    assert.ok(!seen.has(key), `${kind} pattern must be distinct`);
    seen.add(key);
    const total = Array.isArray(pattern)
      ? pattern.reduce((sum, ms) => sum + ms, 0)
      : pattern;
    assert.ok(total > 0 && total <= 150, `${kind} stays subtle`);
  }
});

test("haptic passes the kind's pattern to navigator.vibrate", () => {
  const calls = [];
  withNavigator({ vibrate: (pattern) => calls.push(pattern) }, () => {
    haptic("join");
    haptic("publish");
    haptic("board");
    haptic("settle");
    haptic("tap");
  });
  assert.deepEqual(calls, [
    HAPTIC_PATTERNS.join,
    HAPTIC_PATTERNS.publish,
    HAPTIC_PATTERNS.board,
    HAPTIC_PATTERNS.settle,
    12,
  ]);
});

test("haptic is a silent no-op where vibrate is unsupported", () => {
  withNavigator({}, () => {
    assert.doesNotThrow(() => haptic("join"));
  });
  withNavigator(undefined, () => {
    assert.doesNotThrow(() => haptic("settle"));
  });
});

test("haptic never throws when vibrate itself throws", () => {
  withNavigator(
    {
      vibrate: () => {
        throw new Error("blocked");
      },
    },
    () => {
      assert.doesNotThrow(() => haptic("board"));
    },
  );
});

// Regression coverage for the offline action copy (issue #812; the
// shell banner is ConnectionStatusBar from #941). Pure helpers only:
// no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import { isOffline, offlineActionMessage } from "../src/lib/offline.ts";

function withOnLine(onLine, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: { onLine },
    configurable: true,
  });
  try {
    run();
  } finally {
    if (original) {
      Object.defineProperty(globalThis, "navigator", original);
    } else {
      delete globalThis.navigator;
    }
  }
}

test("isOffline follows navigator.onLine", () => {
  withOnLine(false, () => assert.equal(isOffline(), true));
  withOnLine(true, () => assert.equal(isOffline(), false));
});

test("action copy names the connection, the action, and the retry", () => {
  const message = offlineActionMessage("نضمّك للرحلة");
  assert.match(message, /مفيش نت دلوقتي/);
  assert.match(message, /نضمّك للرحلة/);
  assert.match(message, /أول ما النت يرجع، جرّب تاني/);
});

// Regression coverage for the offline banner + action copy (issue
// #812). Pure helpers only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  OFFLINE_BANNER_TEXT,
  isOffline,
  offlineActionMessage,
} from "../src/lib/offline.ts";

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

test("banner copy names the connection and promises no reload", () => {
  assert.match(OFFLINE_BANNER_TEXT, /مفيش نت/);
  assert.match(OFFLINE_BANNER_TEXT, /من غير ما تحدّث الصفحة/);
});

test("action copy names the connection, the action, and the retry", () => {
  const message = offlineActionMessage("نضمّك للرحلة");
  assert.match(message, /مفيش نت دلوقتي/);
  assert.match(message, /نضمّك للرحلة/);
  assert.match(message, /أول ما النت يرجع، جرّب تاني/);
});

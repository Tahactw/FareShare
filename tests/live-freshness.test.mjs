// Relative freshness + honest stale state for the shared tracking page
// (issue #1253). Pure logic + static page scan: no network, no DOM.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  LIVE_STALE_AFTER_MS,
  liveFreshness,
} from "../src/lib/live-freshness.ts";

const NOW = Date.parse("2026-12-19T21:00:00.000Z");
const ago = (ms) => new Date(NOW - ms).toISOString();

test("stale threshold is 2 minutes (8 missed 15s polls)", () => {
  assert.equal(LIVE_STALE_AFTER_MS, 120_000);
  assert.equal(liveFreshness(ago(120_000), NOW).state, "fresh");
  assert.equal(liveFreshness(ago(120_001), NOW).state, "stale");
});

test("fresh labels count seconds then minutes, Arabic-Indic numerals", () => {
  assert.equal(liveFreshness(ago(0), NOW).label, "آخر تحديث دلوقتي");
  assert.equal(liveFreshness(ago(1_500), NOW).label, "آخر تحديث دلوقتي");
  assert.equal(liveFreshness(ago(2_000), NOW).label, "آخر تحديث من ثانيتين");
  assert.equal(liveFreshness(ago(30_000), NOW).label, "آخر تحديث من ٣٠ ثانية");
  assert.equal(liveFreshness(ago(60_000), NOW).label, "آخر تحديث من دقيقة");
  assert.equal(liveFreshness(ago(90_000), NOW).label, "آخر تحديث من دقيقة");
  assert.equal(liveFreshness(ago(119_000), NOW).label, "آخر تحديث من دقيقة");
});

test("stale labels keep ageing honestly into minutes and hours", () => {
  const twoMin = liveFreshness(ago(121_000), NOW);
  assert.equal(twoMin.state, "stale");
  assert.equal(twoMin.label, "آخر تحديث من دقيقتين");
  assert.equal(liveFreshness(ago(20 * 60_000), NOW).label, "آخر تحديث من ٢٠ دقيقة");
  assert.equal(liveFreshness(ago(3_600_000), NOW).label, "آخر تحديث من ساعة");
  assert.equal(liveFreshness(ago(2 * 3_600_000), NOW).label, "آخر تحديث من ساعتين");
});

test("no/invalid timestamp is the none state, future clamps to now", () => {
  assert.deepEqual(liveFreshness(null, NOW), {
    state: "none",
    ageMs: null,
    label: null,
  });
  assert.equal(liveFreshness(undefined, NOW).state, "none");
  assert.equal(liveFreshness("not-a-date", NOW).state, "none");
  const skewed = liveFreshness(new Date(NOW + 60_000).toISOString(), NOW);
  assert.equal(skewed.state, "fresh");
  assert.equal(skewed.ageMs, 0);
  assert.equal(skewed.label, "آخر تحديث دلوقتي");
});

test("track page ticks locally, shows stale copy, keeps expired state clean", () => {
  const page = readFileSync(
    new URL("../src/app/trips/track/page.tsx", import.meta.url),
    "utf8",
  );
  // 1s local tick, polling cadence untouched (#939).
  assert.match(page, /setInterval\(\(\) => setNowMs\(Date\.now\(\)\), 1_000\)/);
  assert.match(page, /usePolling\(load, \{ intervalMs: 15_000 \}\)/);
  // Honest stale copy + muted last-known CTA; fresh copy unchanged.
  assert.match(page, /الموقع ممكن يكون قديم — ده آخر مكان معروف/);
  assert.match(page, /افتح آخر مكان معروف على الخريطة/);
  assert.match(page, /tabular-nums/);
  // Expired/revoked state unchanged: same clean copy, no trip fields.
  assert.match(page, /اللينك ده خلص/);
  const expiredBlock = page.slice(
    page.indexOf('state === "expired"'),
    page.indexOf('state === "error"'),
  );
  assert.doesNotMatch(expiredBlock, /trip\.|live_lat|destination_label/);
});

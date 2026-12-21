// Pull-to-refresh + freshness primitives (issue #814). Pure logic
// only: gesture math, Arabic freshness wording, and the single-flight
// gate that stops manual pulls and silent timers stacking requests.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_PULL_PX,
  PULL_THRESHOLD_PX,
  createRefreshGate,
  freshnessLabel,
  pullArmed,
  pullDistance,
} from "../src/lib/pull-to-refresh.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("pull distance applies resistance and caps a long drag", () => {
  assert.equal(pullDistance(0), 0);
  assert.equal(pullDistance(-40), 0);
  assert.equal(pullDistance(Number.NaN), 0);
  assert.equal(pullDistance(100), 50);
  assert.equal(pullDistance(10_000), MAX_PULL_PX);
});

test("a pull arms only at the threshold", () => {
  assert.equal(pullArmed(PULL_THRESHOLD_PX - 1), false);
  assert.equal(pullArmed(PULL_THRESHOLD_PX), true);
  // The finger must travel twice the threshold through resistance.
  assert.equal(pullArmed(pullDistance(PULL_THRESHOLD_PX * 2)), true);
});

test("freshness never claims a success that did not happen", () => {
  assert.equal(freshnessLabel(null, Date.now()), null);
  assert.equal(freshnessLabel(Number.NaN, Date.now()), null);
});

test("freshness label ages in clear Egyptian Arabic", () => {
  const now = 1_700_000_000_000;
  const at = (secondsAgo) => freshnessLabel(now - secondsAgo * 1000, now);
  assert.equal(at(0), "اتحدّث دلوقتي");
  assert.equal(at(4), "اتحدّث دلوقتي");
  assert.equal(at(5), "اتحدّث منذ ٥ ثواني");
  assert.equal(at(15), "اتحدّث منذ ١٥ ثانية");
  assert.equal(at(59), "اتحدّث منذ ٥٩ ثانية");
  assert.equal(at(60), "اتحدّث منذ دقيقة واحدة");
  assert.equal(at(120), "اتحدّث منذ دقيقتين");
  assert.equal(at(300), "اتحدّث منذ ٥ دقايق");
  assert.equal(at(900), "اتحدّث منذ ١٥ دقيقة");
  assert.equal(at(3600), "اتحدّث منذ ساعة واحدة");
  assert.equal(at(7200), "اتحدّث منذ ساعتين");
});

test("rapid repeated pulls cannot stack requests", () => {
  const gate = createRefreshGate();
  const first = gate.tryAcquire();
  assert.ok(first);
  assert.equal(gate.inFlight(), true);
  // Every extra pull/timer tick while one fetch runs is turned away.
  assert.equal(gate.tryAcquire(), null);
  assert.equal(gate.tryAcquire(), null);
  gate.release(first);
  assert.equal(gate.inFlight(), false);
  const second = gate.tryAcquire();
  assert.ok(second);
  // A stale finisher cannot release a newer fetch's gate.
  gate.release(first);
  assert.equal(gate.inFlight(), true);
  gate.release(second);
  assert.equal(gate.inFlight(), false);
});

test("all three ride lists wire the shared pull-to-refresh", () => {
  for (const rel of [
    "src/app/home/HomeClient.tsx",
    "src/app/matches/page.tsx",
    "src/app/trips/mine/page.tsx",
  ]) {
    const source = read(rel);
    assert.match(source, /usePullToRefresh/, `${rel} uses the coordinator`);
    assert.match(source, /PullRefreshIndicator/, `${rel} shows the indicator`);
    // #1552: Taha removed the freshness RefreshBar row («ملهاش
    // لازمة»); pull-to-refresh + indicator stay.
    assert.doesNotMatch(source, /RefreshBar/, `${rel} has no RefreshBar row`);
    assert.match(
      source,
      /refreshSilently/,
      `${rel} routes its silent timer through the same gate`,
    );
  }
});

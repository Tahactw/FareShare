// Join-deadline countdown formatting (issue #824). Pure logic only:
// no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  joinCountdown,
  joinCountdownNextChangeMs,
} from "../src/lib/join-countdown.ts";

const NOW = Date.parse("2026-12-17T21:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (offsetMs) => new Date(NOW + offsetMs).toISOString();

test("closed at and after window end", () => {
  assert.deepEqual(joinCountdown(at(0), NOW), {
    state: "closed",
    label: "قفلت",
    remainingMs: 0,
  });
  assert.equal(joinCountdown(at(-1), NOW).label, "قفلت");
  assert.equal(joinCountdown(at(-HOUR), NOW).state, "closed");
});

test("under a minute, and exact minute boundaries round up", () => {
  assert.equal(joinCountdown(at(1), NOW).label, "فاضل أقل من دقيقة");
  assert.equal(joinCountdown(at(59_999), NOW).label, "فاضل أقل من دقيقة");
  assert.equal(joinCountdown(at(MIN), NOW).label, "فاضل دقيقة");
  // 61s left must not read as one minute: it rounds up to two.
  assert.equal(joinCountdown(at(MIN + 1_000), NOW).label, "فاضل دقيقتين");
  assert.equal(joinCountdown(at(2 * MIN), NOW).label, "فاضل دقيقتين");
  assert.equal(joinCountdown(at(6.5 * MIN), NOW).label, "فاضل ٧ دقايق");
  assert.equal(joinCountdown(at(7 * MIN), NOW).label, "فاضل ٧ دقايق");
  assert.equal(joinCountdown(at(10 * MIN), NOW).label, "فاضل ١٠ دقايق");
  assert.equal(joinCountdown(at(11 * MIN), NOW).label, "فاضل ١١ دقيقة");
  assert.equal(joinCountdown(at(59 * MIN), NOW).label, "فاضل ٥٩ دقيقة");
});

test("urgency only in the last five minutes", () => {
  assert.equal(joinCountdown(at(5 * MIN), NOW).state, "urgent");
  assert.equal(joinCountdown(at(5 * MIN + 1), NOW).state, "open");
  assert.equal(joinCountdown(at(30_000), NOW).state, "urgent");
  assert.equal(joinCountdown(at(30 * MIN), NOW).state, "open");
});

test("hours and days for far-out windows, Arabic-Indic numerals", () => {
  assert.equal(joinCountdown(at(HOUR), NOW).label, "فاضل ساعة");
  assert.equal(joinCountdown(at(HOUR + 25 * MIN), NOW).label, "فاضل ساعة و٢٥ دقيقة");
  assert.equal(joinCountdown(at(2 * HOUR), NOW).label, "فاضل ساعتين");
  assert.equal(joinCountdown(at(3 * HOUR + 5 * MIN), NOW).label, "فاضل ٣ ساعات و٥ دقايق");
  assert.equal(joinCountdown(at(23 * HOUR), NOW).label, "فاضل ٢٣ ساعة");
  assert.equal(joinCountdown(at(DAY), NOW).label, "فاضل يوم");
  assert.equal(joinCountdown(at(DAY + 3 * HOUR), NOW).label, "فاضل يوم و٣ ساعات");
  assert.equal(joinCountdown(at(2 * DAY), NOW).label, "فاضل يومين");
  assert.equal(joinCountdown(at(8 * DAY), NOW).label, "فاضل ٨ أيام");
});

test("invalid input yields no label", () => {
  for (const bad of [null, undefined, "", "مش تاريخ", Number.NaN]) {
    const result = joinCountdown(bad, NOW);
    assert.equal(result.state, "invalid");
    assert.equal(result.label, null);
  }
});

test("next-change delay hits boundaries and the deadline, capped at 30s", () => {
  // Far out: refresh at most every 30s.
  assert.equal(joinCountdownNextChangeMs(at(7 * MIN), NOW), 30_000);
  // 6m20s left: label drops to ٦ in 20s.
  assert.equal(joinCountdownNextChangeMs(at(6 * MIN + 20_000), NOW), 20_000);
  // Final seconds: wake exactly at the deadline so it reaches قفلت.
  assert.equal(joinCountdownNextChangeMs(at(10_000), NOW), 10_000);
  // Nothing left to tick once closed or invalid.
  assert.equal(joinCountdownNextChangeMs(at(0), NOW), null);
  assert.equal(joinCountdownNextChangeMs(at(-MIN), NOW), null);
  assert.equal(joinCountdownNextChangeMs(null, NOW), null);
});

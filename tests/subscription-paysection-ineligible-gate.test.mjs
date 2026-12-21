// Subscription pay pitch to a known-ineligible driver (pr-watch
// 2026-12-21, queued candidate from the 05:25 run; Gemini Flash Lite
// GO-WITH-CHANGES after Hydrogen daily-cap 429).
//
// guard_driver_subscription_write refuses INSERT and proof
// (re)submit unless student_status='verified' AND a verified vehicle
// exists. paySection fail-closed only on eligibility===null, and the
// early blocked return only fires with no current/future row — so a
// driver who paid while eligible, then became ineligible (car edited
// back to pending/rejected, student revoked), still saw the renewal
// pitch + InstaPay destination, transferred 200 EGP, and only then
// had the proof upload DB-refused. Pitch banners (renewalDue,
// expired) and the future-branch "pay current month now" text had
// the same hole, including on unknown eligibility.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const card = readFileSync(
  new URL("../src/components/DriverSubscriptionCard.tsx", import.meta.url),
  "utf8",
);

test("paySection fail-closes on known ineligibility, alreadyPaid exempt", () => {
  const payAt = card.indexOf("const paySection = (");
  assert.notEqual(payAt, -1);
  const pay = card.slice(payAt, payAt + 5200);
  const gateAt = pay.indexOf(
    'mode !== "alreadyPaid" &&\n      eligibility !== null &&\n      !driverPublishable(eligibility)',
  );
  assert.notEqual(
    gateAt,
    -1,
    "known-ineligible pay/rejected must not reach transfer instructions",
  );
  const destinationAt = pay.indexOf(") : destination ? (");
  assert.notEqual(destinationAt, -1);
  assert.ok(
    gateAt < destinationAt,
    "ineligibility gate precedes the InstaPay destination",
  );
  assert.match(pay, /ماتحوّلش أي فلوس دلوقتي/);
});

test("alreadyPaid warns proof replace will not register while ineligible", () => {
  assert.match(
    card,
    /تبديل صورة الإثبات مش هيتسجّل غير بعد توثيق حسابك كطالب وعربيتك/,
  );
});

test("renewal and expired pitch banners require known publishable", () => {
  assert.match(
    card,
    /\{renewalDue && !manageOnly && eligibility !== null && publishable \? \(/,
    "renewalDue pitch hidden on unknown/ineligible",
  );
  assert.match(
    card,
    /\{expiredSubscription && !manageOnly && eligibility !== null && publishable \? \(/,
    "expired pitch hidden on unknown/ineligible/manageOnly",
  );
});

test("future-branch pay-current-month pitch requires known publishable", () => {
  assert.match(
    card,
    /eligibility !== null && publishable\s*\?\s*"الشهر الحالي لسه مش مدفوع، فمش هتقدر تنزّل رحلات لحد ما\s*يبدأ الشهر الجاي — أو ادفع الشهر الحالي دلوقتي/,
  );
});

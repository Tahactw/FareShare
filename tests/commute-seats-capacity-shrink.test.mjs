// Driver seats vs shrunk car capacity (pr-watch 2026-12-21): the
// commute/new stepper seeded offerSeats from the car on the first
// gate load, but a silent gate refresh (polling while the
// subscription/car gate blocks) only reseeded when a vehicle newly
// appeared untouched. Shrinking max_passenger_seats in another tab
// (a decrease keeps the car verified) updated driverVehicle to the
// smaller cap while offerSeats stayed above it: the stepper showed
// more seats than the car holds, the fare preview went null and
// mislabeled it an invalid seat price, and submit silently clamped
// seats = min(offerSeats, cap), publishing fewer seats than shown.
// The matches driver-offer instead errors explicitly at submit.
// Fix: clamp offerSeats down on every gate load that returns a car
// (never raise a lower pick on silent refresh), and at submit fail
// explicitly instead of silently clamping.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/commute/new/page.tsx", import.meta.url),
  "utf8",
);

test("gate load clamps offerSeats down to a shrunk car capacity", () => {
  const gate = page.slice(
    page.indexOf("const hadVehicle = driverGateVehicleRef.current !== null;"),
    page.indexOf("const subRows =", page.indexOf("const hadVehicle")),
  );
  assert.match(
    gate,
    /setOfferSeats\(\(v\) =>\s*Math\.max\(1, Math\.min\(v, car\.max_passenger_seats \|\| 1\)\),?\s*\)/,
    "silent refresh clamps seats down to the live capacity",
  );
  // Seeding full capacity stays limited to first load / newly
  // appearing untouched vehicle — a silent refresh must not raise
  // a deliberately lower pick back up.
  assert.match(
    gate,
    /if \(car && \(!silent \|\| \(!hadVehicle && !offerSeatsTouchedRef\.current\)\)\)/,
  );
});

test("submit fails explicitly instead of silently publishing fewer seats", () => {
  assert.doesNotMatch(
    page,
    /Math\.min\(offerSeats, driverVehicle\?\.max_passenger_seats/,
    "no silent seat clamp at submit",
  );
  const driverStart = page.indexOf("// Driver publish, in one step");
  const driverBranch = page.slice(
    driverStart,
    page.indexOf("const { data: tripData, error: tripError }", driverStart),
  );
  assert.match(
    driverBranch,
    /offerSeats > driverVehicle\.max_passenger_seats[\s\S]*?عدد المقاعد لازم يكون من ١ لـ/,
    "over-capacity seats get the matches-style range error",
  );
  assert.match(driverBranch, /const seats = offerSeats;/);
});

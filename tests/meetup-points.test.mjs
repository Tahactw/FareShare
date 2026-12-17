// Regression coverage for meetup-point coordinates (issue #822).
// Pure client helpers only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  MEETUP_POINT_COORDINATES,
  meetupCoordinatesForName,
  meetupDirectionsUrl,
  walkingDistanceLabel,
} from "../src/lib/meetup-points.ts";

// The active selectable points seeded by migration 20261210135000.
const SELECTABLE = [
  "الكافتيريا",
  "بوابة 3",
  "بوابة 1",
  "هندسة",
  "صيدلة",
  "بزنس",
  "علاج",
];

test("every selectable meetup point has on-campus coordinates", () => {
  assert.deepEqual(
    Object.keys(MEETUP_POINT_COORDINATES).sort(),
    [...SELECTABLE].sort(),
  );
  for (const name of SELECTABLE) {
    const point = meetupCoordinatesForName(name);
    assert.ok(point, `${name} must have coordinates`);
    // Real campus is ~30.1536, 31.4316 (El Salam, Cairo–Belbeis Rd).
    // The old DB placeholder centre (30.1296, 31.3339) is ~10 km away
    // and must never come back.
    assert.ok(Math.abs(point.lat - 30.1536) < 0.01, `${name} lat on campus`);
    assert.ok(Math.abs(point.lng - 31.4316) < 0.01, `${name} lng on campus`);
  }
});

test("lookup tolerates Arabic-Indic digits and stray whitespace", () => {
  assert.deepEqual(
    meetupCoordinatesForName("بوابة ٣"),
    meetupCoordinatesForName("بوابة 3"),
  );
  assert.deepEqual(
    meetupCoordinatesForName("  بوابة   ١ "),
    meetupCoordinatesForName("بوابة 1"),
  );
});

test("unknown/legacy points degrade to null (name-only UI)", () => {
  assert.equal(meetupCoordinatesForName("Main Gate Pickup"), null);
  assert.equal(meetupCoordinatesForName("البوابة الرئيسية"), null);
  assert.equal(meetupCoordinatesForName(""), null);
  assert.equal(meetupCoordinatesForName(null), null);
  assert.equal(meetupCoordinatesForName(undefined), null);
});

test("directions link carries only the meetup point, per platform", () => {
  const point = meetupCoordinatesForName("هندسة");
  const google = meetupDirectionsUrl(
    point,
    "Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile",
  );
  assert.equal(
    google,
    `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lng}&travelmode=walking`,
  );
  const apple = meetupDirectionsUrl(
    point,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
  );
  assert.equal(
    apple,
    `https://maps.apple.com/?daddr=${point.lat},${point.lng}&dirflg=w`,
  );
  // Desktop falls back to Google Maps.
  assert.match(
    meetupDirectionsUrl(point, "Mozilla/5.0 (Windows NT 10.0) Chrome/120"),
    /^https:\/\/www\.google\.com\/maps\//,
  );
});

test("walking label is approximate Arabic and rejects bad input", () => {
  const gate = meetupCoordinatesForName("بوابة 1");
  // ~500 m north of the campus approximation.
  const label = walkingDistanceLabel(
    { lat: gate.lat + 0.0045, lng: gate.lng },
    gate,
  );
  assert.match(label, /^تقريبًا /);
  assert.match(label, /مشي$/);
  // Standing at the point reads as "very close", not a fake ٠ متر.
  assert.match(walkingDistanceLabel(gate, gate), /قريب جدًا/);
  assert.equal(walkingDistanceLabel(null, gate), null);
  assert.equal(walkingDistanceLabel(gate, null), null);
  assert.equal(
    walkingDistanceLabel({ lat: Number.NaN, lng: 31.43 }, gate),
    null,
  );
  assert.equal(walkingDistanceLabel({ lat: 91, lng: 31.43 }, gate), null);
});

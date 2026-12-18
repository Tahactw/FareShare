// Driver trust card coverage (issue #952).
// Pure helper + source contracts: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { normalizeDriverTrust } from "../src/lib/driver-trust.ts";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("new driver never shows the fake default 5.0 rating", () => {
  // user_profiles.rating_avg defaults to 5.00 with rating_count = 0.
  const trust = normalizeDriverTrust({ ratingAvg: 5.0, ratingCount: 0 });
  assert.equal(trust.isRated, false);
  assert.equal(trust.ratingAvg, null);
  assert.equal(trust.ratingCount, 0);
  assert.equal(trust.isNew, true);
});

test("missing or malformed rating data is treated as unrated", () => {
  for (const input of [
    {},
    { ratingAvg: null, ratingCount: null },
    { ratingAvg: "abc", ratingCount: 3 },
    { ratingAvg: 9.9, ratingCount: 3 },
    { ratingAvg: 4.5, ratingCount: -2 },
  ]) {
    const trust = normalizeDriverTrust(input);
    assert.equal(trust.isRated, false, JSON.stringify(input));
    assert.equal(trust.ratingAvg, null, JSON.stringify(input));
  }
});

test("experienced driver keeps the real rating, trips, and badges", () => {
  const trust = normalizeDriverTrust({
    ratingAvg: "4.90",
    ratingCount: 37,
    completedTrips: 52,
    studentVerified: true,
    driverVerified: true,
    vehicleVerified: true,
  });
  assert.equal(trust.isRated, true);
  assert.equal(trust.ratingAvg, 4.9);
  assert.equal(trust.ratingCount, 37);
  assert.equal(trust.completedTrips, 52);
  assert.equal(trust.isNew, false);
  assert.deepEqual(
    [trust.studentVerified, trust.driverVerified, trust.vehicleVerified],
    [true, true, true],
  );
});

test("completed trips without ratings still count as experience", () => {
  const trust = normalizeDriverTrust({
    ratingAvg: 5.0,
    ratingCount: 0,
    completedTrips: 3,
  });
  assert.equal(trust.isRated, false);
  assert.equal(trust.completedTrips, 3);
  assert.equal(trust.isNew, false);
});

test("RPC migration returns rating only with real ratings, no private data", () => {
  const sql = read("migrations/20261218130000_driver_trust_card.sql");
  const bundle = read("supabase/01_schema_bundle.sql");
  for (const needle of [
    "driver_rating_avg",
    "creator.rating_count > 0",
    "up.rating_count > 0 THEN up.rating_avg ELSE NULL",
    "driver_completed_trips",
    "completed_driver_trips",
    "vehicle_verified",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
  // The trust RPCs must never expose phone/email/documents/plate.
  for (const forbidden of [
    "phone_e164",
    "university_email",
    "plate_number",
    "s3_object_key",
    "instapay_handle",
    "wallet_phone",
  ]) {
    assert.ok(!sql.includes(forbidden), `migration leaks ${forbidden}`);
  }
  // Same caller restrictions as get_trip_members on both RPCs.
  assert.match(sql, /student_status = 'verified'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_trip_members\(UUID\) FROM PUBLIC, anon/);
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.get_trip_sheet_enrichment\(UUID\[\]\) FROM PUBLIC, anon/,
  );
});

test("card renders honest new-driver copy and badges, never a fake rating", () => {
  const card = read("src/components/DriverTrustCard.tsx");
  assert.match(card, /جديد على FareShare/);
  assert.match(card, /طالب موثّق/);
  assert.match(card, /سائق موثّق/);
  assert.match(card, /العربية موثّقة/);
  assert.match(card, /normalizeDriverTrust/);
  assert.doesNotMatch(card, /props\.(phone|plate|email)/);
});

test("pre-join and lobby surfaces use the card; dead lobby embed is gone", () => {
  assert.match(read("src/app/matches/page.tsx"), /<DriverTrustCard/);
  assert.match(read("src/app/home/HomeClient.tsx"), /<DriverTrustCard/);
  const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");
  assert.match(lobby, /<DriverTrustCard/);
  assert.doesNotMatch(lobby, /user_profiles\(full_name, faculty, rating_avg\)/);
});

test("home pre-join card shows the car like matches, label RPC leaks no plate", () => {
  const sql = read("migrations/20261218230000_driver_card_vehicle_label.sql");
  const bundle = read("supabase/01_schema_bundle.sql");
  for (const needle of ["vehicle_label TEXT", "tp.role = 'driver'", "vehicle_make"]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
  for (const forbidden of ["plate_number", "phone_e164", "university_email"]) {
    assert.ok(!sql.includes(forbidden), `migration leaks ${forbidden}`);
  }
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_trip_members\(UUID\) FROM PUBLIC, anon/);
  const home = read("src/app/home/HomeClient.tsx");
  assert.match(home, /vehicleLabel=\{driver\.vehicle_label\}/);
});

test("meetup/boarding screen shows the driver card to confirmed members", () => {
  const meetup = read("src/app/trips/[id]/meetup/ClientPage.tsx");
  assert.match(meetup, /<DriverTrustCard/);
  assert.match(meetup, /get_trip_members/);
  assert.match(meetup, /vehicleLabel=\{driverCard\.vehicle_label\}/);
  // Driver trips only, confirmed-member gate, never the driver's own
  // card, and the read is fail-soft (never blocks arrival/boarding).
  assert.match(meetup, /trip_mode === "driver_carpool"/);
  assert.match(meetup, /actorId !== driverCard\.user_id/);
  assert.match(meetup, /"confirmed", "arrived_meetup", "boarded"/);
  assert.match(meetup, /driverReadFailed/);
  assert.doesNotMatch(meetup, /driverCard\.(phone|plate|email)/);
});

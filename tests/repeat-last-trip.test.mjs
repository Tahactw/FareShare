// Regression coverage for the one-tap repeat-last-trip shortcut
// (issue #816). Pure client rules only: no network, no production
// credentials, no production data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  REPEAT_DESTINATION_LABELS,
  buildRepeatHref,
  isMeetupPointId,
  pickRepeatLastTrip,
  resolveRepeatPrefill,
} from "../src/lib/repeat-last-trip.ts";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const MEETUP = "123e4567-e89b-12d3-a456-426614174000";

function row(overrides = {}) {
  return {
    destination_label: "مدينة نصر",
    dropoff_label: null,
    meetup_point_id: MEETUP,
    status: "completed",
    created_at: "2026-12-16T12:00:00Z",
    departure_window_end: "2026-12-16T13:00:00Z",
    ...overrides,
  };
}

test("repeat labels match the commute form corridors (no drift)", () => {
  const page = readFileSync(
    new URL("../src/app/commute/new/page.tsx", import.meta.url),
    "utf8",
  );
  for (const label of REPEAT_DESTINATION_LABELS) {
    assert.ok(
      page.includes(`label: '${label}'`),
      `corridor label missing from commute form: ${label}`,
    );
  }
});

test("first-time student (no history) gets no card", () => {
  assert.equal(pickRepeatLastTrip([], NOW), null);
});

test("last completed trip wins, with its meetup point", () => {
  const picked = pickRepeatLastTrip(
    [
      row({ destination_label: "المعادي", created_at: "2026-12-15T12:00:00Z" }),
      row({ destination_label: "مدينة نصر", created_at: "2026-12-16T12:00:00Z" }),
    ],
    NOW,
  );
  assert.deepEqual(picked, {
    destination: "مدينة نصر",
    meetupPointId: MEETUP,
  });
});

test("joined trip repeats the student's own dropoff zone", () => {
  const picked = pickRepeatLastTrip(
    [row({ destination_label: "التجمع الخامس", dropoff_label: "مدينة نصر" })],
    NOW,
  );
  assert.equal(picked.destination, "مدينة نصر");
});

test("created trip whose window ended is repeatable history", () => {
  const picked = pickRepeatLastTrip(
    [row({ status: "matching" })],
    NOW,
  );
  assert.equal(picked.destination, "مدينة نصر");
});

test("live or cancelled trips are never offered as repeat", () => {
  for (const status of ["matching", "locked", "boarding", "in_progress"]) {
    assert.equal(
      pickRepeatLastTrip(
        [row({ status, departure_window_end: "2026-12-17T13:00:00Z" })],
        NOW,
      ),
      null,
      status,
    );
  }
  assert.equal(
    pickRepeatLastTrip([row({ status: "cancelled" })], NOW),
    null,
  );
});

test("legacy free-text destination never promises a prefill", () => {
  assert.equal(
    pickRepeatLastTrip(
      [row({ destination_label: "شارع التسعين عند النادي" })],
      NOW,
    ),
    null,
  );
});

test("malformed meetup id is dropped, destination kept", () => {
  const picked = pickRepeatLastTrip(
    [row({ meetup_point_id: "not-a-uuid" })],
    NOW,
  );
  assert.deepEqual(picked, { destination: "مدينة نصر", meetupPointId: null });
  assert.equal(isMeetupPointId(MEETUP), true);
  assert.equal(isMeetupPointId(null), false);
  assert.equal(isMeetupPointId("123"), false);
});

test("repeat href carries only zone + meetup (+ driver mode)", () => {
  const href = buildRepeatHref({
    destination: "مدينة نصر",
    meetupPointId: MEETUP,
  });
  const url = new URL(href, "https://example.test");
  assert.equal(url.pathname, "/commute/new");
  assert.equal(url.searchParams.get("dest"), "مدينة نصر");
  assert.equal(url.searchParams.get("meetup"), MEETUP);
  assert.equal(url.searchParams.get("repeat"), "1");
  // No stale time/seats/price ever ride along.
  for (const key of ["time", "seats", "price", "departure"]) {
    assert.equal(url.searchParams.has(key), false, key);
  }
  const driverUrl = new URL(
    buildRepeatHref(
      { destination: "المعادي", meetupPointId: null },
      { driverMode: true },
    ),
    "https://example.test",
  );
  assert.equal(driverUrl.searchParams.get("mode"), "drive");
  assert.equal(driverUrl.searchParams.has("meetup"), false);
});

test("prefill never overrides a saved draft silently", () => {
  const resolved = resolveRepeatPrefill({
    draftDestination: "المعادي",
    destParam: "مدينة نصر",
  });
  assert.equal(resolved.kind, "draft");
  assert.equal(resolved.destination, "المعادي");
  assert.ok(resolved.notice.includes("مسودة محفوظة"));
  assert.ok(resolved.notice.includes("مدينة نصر"));
});

test("draft matching the repeat zone needs no warning", () => {
  const resolved = resolveRepeatPrefill({
    draftDestination: "مدينة نصر",
    destParam: "مدينة نصر",
  });
  assert.equal(resolved.kind, "draft");
  assert.equal(resolved.notice, null);
});

test("no draft: repeat zone prefills with a visible notice", () => {
  const resolved = resolveRepeatPrefill({
    draftDestination: null,
    destParam: "مدينة نصر",
  });
  assert.equal(resolved.kind, "repeat");
  assert.equal(resolved.destination, "مدينة نصر");
  assert.ok(resolved.notice.includes("مشوارك اللي فات"));
});

test("unknown dest param prefills nothing", () => {
  assert.deepEqual(
    resolveRepeatPrefill({ draftDestination: null, destParam: "حلوان" }),
    { kind: "none", destination: null, notice: null },
  );
  assert.deepEqual(
    resolveRepeatPrefill({ draftDestination: null, destParam: null }),
    { kind: "none", destination: null, notice: null },
  );
});

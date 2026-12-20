import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Taha 2026-12-20 20:17 EET: student group lobby simplification —
// no 5-step lifecycle stepper, no family-share on student ride-split
// trips (driver carpool only), SOS everywhere, and no notification
// when a trip finishes.
const lobby = readFileSync("src/app/trips/[id]/lobby/ClientPage.tsx", "utf8");
const meetup = readFileSync("src/app/trips/[id]/meetup/ClientPage.tsx", "utf8");
const actions = readFileSync("src/components/TripSafetyActions.tsx", "utf8");

test("lifecycle stepper is gone from the lobby", () => {
  assert.ok(!lobby.includes("تقدم الرحلة"));
  assert.ok(!lobby.includes("['matching', 'التجميع']"));
  // Functional actions stay: lifecycle advance button + status pill.
  assert.ok(lobby.includes("advanceTripLifecycle"));
  assert.ok(lobby.includes("{statusLabel}"));
});

test("family share is driver-carpool only, SOS stays everywhere", () => {
  assert.ok(actions.includes("canShare: boolean"));
  assert.ok(actions.includes("{canShare ? ("));
  assert.ok(actions.includes('canShare && panel === "share"'));
  assert.ok(actions.includes("طوارئ SOS"));
  assert.ok(lobby.includes("canShare={asText(tripRow.trip_mode) === 'driver_carpool'}"));
  assert.ok(meetup.includes('canShare={trip.trip_mode === "driver_carpool"}'));
});

test("no trip-finished notification exists", () => {
  const migrations = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(`migrations/${f}`, "utf8"))
    .join("\n");
  // No notification type for a finished trip, and no notify_push call
  // gated on the completed status.
  assert.ok(!migrations.includes("'trip_completed'") ||
    !/notify_push\([^)]*trip_completed/.test(migrations));
  assert.ok(!/NEW\.status = 'completed'[\s\S]{0,400}notify_push/.test(migrations));
});

test("finished student-group card + calculator/rating flow removed", () => {
  const home = readFileSync("src/app/home/HomeClient.tsx", "utf8");
  const summary = readFileSync("src/app/trips/[id]/summary/ClientPage.tsx", "utf8");
  // Home completed card: driver trips only.
  assert.ok(home.includes('if (trip.trip_mode !== "driver_carpool") return true;'));
  // Summary (fare calculator + rating) gated to driver carpool.
  assert.ok(summary.includes('trip.trip_mode !== "driver_carpool" && !isPreview'));
  assert.ok(summary.includes("حساب الأجرة بينكم وبين بعض على طول"));
  // Lobby/meetup completion lands student groups home, not summary.
  assert.ok(lobby.includes("asText(tripRowNow.trip_mode) === 'driver_carpool'"));
  assert.ok(meetup.includes('trip.trip_mode === "driver_carpool"'));
});

test("driver promo card removed from home, registration stays in profile", () => {
  const home = readFileSync("src/app/home/HomeClient.tsx", "utf8");
  const profile = readFileSync("src/app/profile/page.tsx", "utf8");
  assert.ok(!home.includes("عندك عربية؟ غطّي بنزينك"));
  assert.ok(profile.includes("/driver/vehicles"));
});

test("أخرى free-text destination in both pickers", () => {
  const page = readFileSync("src/app/commute/new/page.tsx", "utf8");
  assert.equal(page.split("أخرى — مكان تاني").length - 1, 2);
  assert.ok(page.includes("CUSTOM_DESTINATION_MAX = 50"));
  assert.ok(page.includes("اكتب اسم المنطقة اللي رايحها الأول"));
  assert.ok(page.includes("destination_label: effectiveDestinationLabel"));
  assert.ok(page.includes("اكتب اسم المنطقة… زي شبرا، حلوان، الجيزة"));
});

test("سونار renamed to رادار in all user-visible copy", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
    );
  for (const file of walk("src").filter((f) => /\.tsx?$/.test(f))) {
    assert.ok(!readFileSync(file, "utf8").includes("سونار"), file);
  }
});

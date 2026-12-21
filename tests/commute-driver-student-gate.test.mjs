// Driver publish student gate (pr-watch 2026-12-21): the commute/new
// driver branch live-read only driver_status at submit, then checked
// car + subscription and inserted the trip. The DB policy
// trips_insert_verified_creator also requires student_status =
// 'verified', so a verified driver whose student status flipped to
// pending_review/rejected/suspended (ID re-upload, admin action)
// while the form sat open got an RLS refusal surfaced as
// WRITE_CONFLICT — and the catch reported it as «عندك رحلة شغالة
// دلوقتي», a remedy (leave your group) for a group that may not
// exist. The rider branch on the same page and the matches
// driver-offer gate both check student status first; the driver
// publish branch must too, reusing the rider messages.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/commute/new/page.tsx", import.meta.url),
  "utf8",
);

// Driver publish branch: from its comment to the trip insert (the
// rider branch above it has its own tripData insert).
const driverStart = page.indexOf("// Driver publish, in one step");
const driverBranch = page.slice(
  driverStart,
  page.indexOf("const { data: tripData, error: tripError }", driverStart),
);

test("driver publish live-reads student_status with driver_status", () => {
  assert.match(driverBranch, /\.select\('student_status,driver_status'\)/);
  assert.match(driverBranch, /liveStudentStatus =/);
});

test("driver publish gates on student status before the insert", () => {
  const gate = driverBranch.indexOf("effectiveStudentStatus");
  const carCheck = driverBranch.indexOf("if (db && !driverVehicle)");
  assert.ok(gate !== -1, "student gate present in driver branch");
  assert.ok(gate < carCheck, "student gate precedes car/subscription/insert");
  // Suspended has no re-upload remedy; other non-verified statuses
  // reuse the rider branch's verify-first message.
  assert.match(
    driverBranch,
    /effectiveStudentStatus === 'suspended'[\s\S]*?حسابك موقوف حاليًا/,
  );
  assert.match(
    driverBranch,
    /effectiveStudentStatus !== null &&\s*effectiveStudentStatus !== 'verified'[\s\S]*?لازم توثيق الطالب يخلص الأول/,
  );
});

test("driver CTA names the student gate ahead of vehicle/subscription", () => {
  const cta = page.slice(page.indexOf("'بننشر رحلتك في البحث…'"));
  const studentLabel = cta.indexOf("توثيق الطالب لازم يخلص الأول عشان تنشئ رحلة");
  const vehicleLabel = cta.indexOf("سجّل عربيتك الأول عشان تنشر");
  assert.ok(studentLabel !== -1, "driver CTA carries the student label");
  assert.ok(
    studentLabel < vehicleLabel,
    "student label precedes vehicle/subscription labels",
  );
});

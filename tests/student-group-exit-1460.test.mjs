// #1460 regression: after «اتجمعتوا خلاص» the student group had no exit
// (leave was gated to matching/locked in both UI and leave_trip), so the
// admin/member could neither leave/close nor create another group.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canChangeMeetupPoint, canLeaveTrip } from "../src/lib/trip-lifecycle.ts";

const base = { tripMode: "rider_split", hasActiveParticipant: true };

test("student admin and member can leave in every non-terminal state", () => {
  for (const status of ["matching", "locked", "boarding", "in_progress"]) {
    assert.equal(canLeaveTrip({ ...base, status, isCreator: true }), true, `admin ${status}`);
    assert.equal(canLeaveTrip({ ...base, status, isCreator: false }), true, `member ${status}`);
  }
  // Orphan creator row: leave is still the cleanup/close path.
  assert.equal(
    canLeaveTrip({ ...base, status: "boarding", isCreator: true, hasActiveParticipant: false }),
    true,
  );
});

test("terminal student groups and post-boarding driver trips stay closed to leave", () => {
  for (const status of ["completed", "cancelled", "unknown"]) {
    assert.equal(canLeaveTrip({ ...base, status, isCreator: true }), false, status);
  }
  for (const status of ["boarding", "in_progress"]) {
    assert.equal(
      canLeaveTrip({ status, tripMode: "driver_carpool", isCreator: true, hasActiveParticipant: true }),
      false,
      `driver ${status}`,
    );
  }
  assert.equal(
    canLeaveTrip({ ...base, status: "boarding", isCreator: false, hasActiveParticipant: false }),
    false,
  );
});

test("lobby uses the shared exit gate and migration opens leave_trip for student groups", () => {
  const lobby = readFileSync("src/app/trips/[id]/lobby/ClientPage.tsx", "utf8");
  assert.match(lobby, /canLeaveTrip\(\{/);
  assert.match(lobby, /مغادرة الجروب/);
  const migration = readFileSync(
    "migrations/20261220160000_student_group_exit_1460.sql",
    "utf8",
  );
  assert.match(migration, /v_trip\.trip_mode = 'rider_split'/);
  assert.match(migration, /v_trip\.status IN \('boarding', 'in_progress'\)/);
  assert.match(migration, /RETURN 'cancelled_empty'/);
  assert.match(migration, /creator_id = v_next/);
});

test("student admin sees meetup change in gathered state, members do not", () => {
  for (const status of ["matching", "locked", "boarding", "in_progress"]) {
    assert.equal(
      canChangeMeetupPoint({ status, tripMode: "rider_split", isCreator: true }),
      true,
      `admin ${status}`,
    );
    assert.equal(
      canChangeMeetupPoint({ status, tripMode: "rider_split", isCreator: false }),
      false,
      `member ${status}`,
    );
  }
  assert.equal(
    canChangeMeetupPoint({ status: "boarding", tripMode: "driver_carpool", isCreator: true }),
    false,
  );
  const lobby = readFileSync("src/app/trips/[id]/lobby/ClientPage.tsx", "utf8");
  assert.match(lobby, /showMeetupChange/);
  assert.match(lobby, /'boarding', 'in_progress'/);
  const migration = readFileSync(
    "migrations/20261220160000_student_group_exit_1460.sql",
    "utf8",
  );
  assert.match(migration, /OLD\.trip_mode = 'rider_split'/);
});

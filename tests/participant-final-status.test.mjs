// Issue #956: completion closes participant statuses exactly as the
// DB trigger does; no-show only for confirmed-never-arrived.
import test from "node:test";
import assert from "node:assert/strict";
import { finalParticipantStatus } from "../src/lib/participant-final-status.ts";

const base = { boardedAt: null, isCreator: false, role: "rider" };

test("boarded and host complete, never no-show", () => {
  assert.equal(finalParticipantStatus({ ...base, status: "boarded" }), "completed");
  assert.equal(finalParticipantStatus({ ...base, status: "confirmed", boardedAt: "2026-12-18T10:00:00Z" }), "completed");
  assert.equal(finalParticipantStatus({ ...base, status: "confirmed", isCreator: true, role: "split_host" }), "completed");
  assert.equal(finalParticipantStatus({ ...base, status: "confirmed", role: "driver" }), "completed");
});

test("confirmed never arrived is the only no-show", () => {
  assert.equal(finalParticipantStatus({ ...base, status: "confirmed" }), "no_show");
  assert.equal(
    finalParticipantStatus({ ...base, status: "arrived_meetup" }),
    "cancelled",
    "showed up but did not board: closed without no-show count",
  );
  assert.equal(finalParticipantStatus({ ...base, status: "requested" }), "cancelled");
});

test("already-closed statuses are unchanged (exactly-once)", () => {
  for (const status of ["cancelled", "completed", "no_show"]) {
    assert.equal(finalParticipantStatus({ ...base, status }), "unchanged");
  }
});

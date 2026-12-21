// Home trip-card per-account state identity clear (pr-watch 2026-12-21).
//
// HomeClient's identity-invalidation handler cleared the open card,
// members, meetup, error and avatar URLs, but NOT switchFromTripId,
// waitlistJoinedTripId or driverEligibility. The card itself closes on
// a cross-tab account switch, so the leak surfaced on the NEXT card the
// new account opened: the previous account's active-trip id rendered
// «بدّل للمشوار ده» / «ارجع لمشواري الحالي» (linking into the previous
// account's lobby), a waitlist join by the previous account disabled
// the join button with «إنت في قائمة الانتظار» for an account that
// never joined, and the previous driver's eligibility kept rendering
// publishable/blocked copy for the new driver until (unless) a fresh
// eligibility load replaced it. joinWaitlistFromCard also had no
// identity-epoch guard unlike its joinFromCard sibling, so a waitlist
// RPC resolving after a switch stamped the joined state (and cleared
// the joining spinner) under the new identity.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = readFileSync(
  path.join(root, "src/app/home/HomeClient.tsx"),
  "utf8",
);

function sliceBetween(startMarker, endMarker) {
  const start = home.indexOf(startMarker);
  assert.notEqual(start, -1, `${startMarker} not found`);
  const rest = home.slice(start);
  const end = rest.indexOf(endMarker, startMarker.length);
  return end === -1 ? rest : rest.slice(0, end);
}

test("identity invalidation clears switch, waitlist and eligibility state", () => {
  const handler = sliceBetween(
    "useAuthIdentityInvalidation(() => {",
    "\n  });",
  );
  assert.match(handler, /setSwitchFromTripId\(null\)/);
  assert.match(handler, /setWaitlistJoinedTripId\(null\)/);
  assert.match(handler, /setDriverEligibility\(null\)/);
});

test("joinWaitlistFromCard epoch-guards its post-await state writes", () => {
  const body = sliceBetween(
    "async function joinWaitlistFromCard()",
    "\n  async function joinFromCard",
  );
  assert.match(
    body,
    /const epoch = identityEpochRef\.current;/,
    "captures the identity epoch like joinFromCard",
  );
  assert.match(body, /const stale = \(\) => epoch !== identityEpochRef\.current;/);
  const rpcAt = body.indexOf('db.rpc("join_waitlist"');
  assert.notEqual(rpcAt, -1);
  const afterRpc = body.slice(rpcAt);
  assert.match(
    afterRpc,
    /if \(stale\(\)\) return;/,
    "a result landing after an account switch writes nothing",
  );
  assert.ok(
    afterRpc.indexOf("if (stale()) return;") <
      afterRpc.indexOf("setWaitlistJoinedTripId"),
    "stale check runs before stamping the joined state",
  );
  assert.match(
    body,
    /finally \{\s*if \(!stale\(\)\) setCardJoining\(false\);/,
    "stale finally must not clear the new identity's joining spinner",
  );
});

test("opening a card drops the previous card's switch offer", () => {
  const body = sliceBetween(
    "async function openTripCard(trip: Trip)",
    "\n  async function joinWaitlistFromCard",
  );
  assert.match(
    body,
    /setSwitchFromTripId\(null\)/,
    "switch offer belongs to the card that produced it",
  );
});

// Switch-offer per-account state identity clear (pr-watch 2026-12-21).
//
// Residual siblings of the home card fix (#1503): HomeClient's
// identity-invalidation handler clears its switchFromTripId, but the
// lobby and matches handlers missed theirs. In the lobby the switch
// buttons render whenever canJoin (independent of the cleared
// joinError), so after a cross-tab account switch the new verified
// account saw «بدّل للمشوار ده» / «ارجع لمشواري الحالي» pointing at
// the PREVIOUS account's active trip, and the switch button called
// handleJoinTrip(previousTripId) as p_replace_trip_id under the new
// session. In matches, switchButtons render inside any later error
// banner, so the new account's unrelated load/offline/start-lobby
// error resurrected the previous account's switch buttons + lobby
// link, and clicking switch ran reserveSeat(oldMatch, oldFromTripId)
// with the new account's intent. The lobby handler also missed the
// creator remove trio: removeParticipant's finally is epoch-guarded,
// so an identity switch mid-RPC left removePendingId stuck (disabled
// spinner) for a returning creator, and a persisted removeArmedId
// let the first tap after an identity round-trip execute the
// removal without the arming tap.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lobby = readFileSync(
  path.join(root, "src/app/trips/[id]/lobby/ClientPage.tsx"),
  "utf8",
);
const matches = readFileSync(
  path.join(root, "src/app/matches/page.tsx"),
  "utf8",
);

function invalidationHandler(source) {
  const startMarker = "useAuthIdentityInvalidation(() => {";
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, "identity invalidation handler not found");
  const rest = source.slice(start);
  const end = rest.indexOf("\n  });", startMarker.length);
  assert.notEqual(end, -1, "identity invalidation handler end not found");
  return rest.slice(0, end);
}

test("lobby identity invalidation clears the switch offer", () => {
  const handler = invalidationHandler(lobby);
  assert.match(handler, /setSwitchFromTripId\(null\)/);
});

test("lobby identity invalidation clears the remove trio", () => {
  const handler = invalidationHandler(lobby);
  assert.match(handler, /setRemoveArmedId\(null\)/);
  assert.match(handler, /setRemovePendingId\(null\)/);
  assert.match(handler, /setRemoveError\(null\)/);
});

test("matches identity invalidation clears the switch offer", () => {
  const handler = invalidationHandler(matches);
  assert.match(handler, /setSwitchOffer\(null\)/);
});

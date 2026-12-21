// Home sonar list identity clear (remy-work 2026-12-21).
//
// HomeClient's identity-invalidation handler cleared the cards and
// per-account stamps but never trips/error/hasLoadedTripsRef.
// loadTrips only shows loading when mode=initial AND
// !hasLoadedTripsRef, so after a cross-tab account switch the
// previous account's bubbles stayed visible and tappable during the
// reload — and indefinitely if that reload failed (catch only sets
// the error banner). The list is viewer-filtered (blocked
// creators/participants + gender policy vs profile.gender), so it is
// per-account data: e.g. a female student's list (incl. female_only,
// excl. her blocked creators) rendered under a male account that
// just signed in. Matches already clears setMatches([])
// synchronously in its handler.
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

function handlerSlice() {
  const start = home.indexOf("useAuthIdentityInvalidation(() => {");
  assert.notEqual(start, -1, "identity handler not found");
  const rest = home.slice(start);
  const end = rest.indexOf("\n  });", 10);
  return end === -1 ? rest : rest.slice(0, end);
}

test("identity invalidation clears the previous account's sonar list", () => {
  const handler = handlerSlice();
  assert.match(handler, /setTrips\(\[\]\)/);
  assert.match(handler, /setError\(null\)/);
  // Without this the reload keeps loading=false and the cleared
  // list renders as a false «no trips» empty state instead of the
  // searching state.
  assert.match(handler, /hasLoadedTripsRef\.current = false/);
});

test("clears land before the reload is kicked off", () => {
  const handler = handlerSlice();
  const refreshAt = handler.indexOf("refreshInitial()");
  assert.notEqual(refreshAt, -1);
  assert.ok(handler.indexOf("setTrips([])") < refreshAt);
  assert.ok(handler.indexOf("hasLoadedTripsRef.current = false") < refreshAt);
});

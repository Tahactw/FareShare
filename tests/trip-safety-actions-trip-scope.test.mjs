// TripSafetyActions trip scoping: the component holds the open panel,
// SOS state and the family share-token URL in useState. Client-side
// navigation from trip A's lobby/meetup to trip B's reuses the instance
// (same tree position, trip prop flips without unmount), so without
// scoping, A's share-token URL and SOS-sent state render inside B —
// and B's revoke button would revoke B's link while showing A's URL.
// Contract: state resets when tripId changes, async handlers drop
// results minted for a previous trip, and both call sites key by trip.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const component = readFileSync(
  new URL("../src/components/TripSafetyActions.tsx", import.meta.url),
  "utf8",
);
const lobby = readFileSync(
  new URL("../src/app/trips/[id]/lobby/ClientPage.tsx", import.meta.url),
  "utf8",
);
const meetup = readFileSync(
  new URL("../src/app/trips/[id]/meetup/ClientPage.tsx", import.meta.url),
  "utf8",
);

test("state resets when the trip changes", () => {
  assert.match(component, /const \[stateTripId, setStateTripId\] = useState\(tripId\);/);
  const resetAt = component.indexOf("if (stateTripId !== tripId)");
  assert.ok(resetAt !== -1, "trip-change reset must exist");
  const resetBlock = component.slice(resetAt, resetAt + 400);
  for (const setter of [
    'setPanel("none")',
    'setSosState("idle")',
    'setShareState("idle")',
    'setShareUrl("")',
    'setShareExpiresAt("")',
    "setCopied(false)",
  ]) {
    assert.ok(resetBlock.includes(setter), `reset must include ${setter}`);
  }
});

test("async handlers capture their trip and drop stale results", () => {
  // sendSos, createShareLink, revokeShareLink, shareOrCopy.
  assert.equal(component.match(/const forTripId = tripId;/g)?.length, 4);
  assert.match(component, /useEffect\(\(\) => \{\s*tripIdRef\.current = tripId;/);
  // A share token minted for the old trip never renders in the new one:
  // the stale check must precede setShareUrl.
  const guardAt = component.indexOf(
    "if (tripIdRef.current !== forTripId) return;",
    component.indexOf("createShareLink"),
  );
  const setUrlAt = component.indexOf("setShareUrl(`");
  assert.ok(guardAt !== -1 && setUrlAt !== -1 && guardAt < setUrlAt);
  // SOS confirmed for the old trip is not filed after a trip change:
  // the guard sits between the GPS fix and the RPC.
  const sosGuardAt = component.indexOf(
    "if (tripIdRef.current !== forTripId) return;",
    component.indexOf("sendSos"),
  );
  const rpcAt = component.indexOf('db.rpc("send_trip_sos"');
  assert.ok(sosGuardAt !== -1 && rpcAt !== -1 && sosGuardAt < rpcAt);
});

test("busy lock is only released by the trip that took it", () => {
  assert.doesNotMatch(component, /busyRef\.current = (?:true|false)/);
  assert.equal(
    component.match(/if \(busyRef\.current === tripId\) return;/g)?.length,
    3,
  );
  assert.equal(
    component.match(
      /if \(busyRef\.current === forTripId\) busyRef\.current = null;/g,
    )?.length,
    3,
  );
});

test("both call sites key the component by trip id", () => {
  assert.match(
    lobby,
    /<TripSafetyActions\s+key=\{asText\(tripRow\.id\) \|\| routeId\}/,
  );
  assert.match(meetup, /<TripSafetyActions\s+key=\{trip\.id\}/);
});

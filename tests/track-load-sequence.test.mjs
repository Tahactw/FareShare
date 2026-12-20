// Shared-trip page load race (remy-work 2026-12-20): the public
// /trips/track page polls get_shared_trip through the deduping poller,
// but the error-state retry used to call load() directly and load()
// had no sequence guard — a delayed response that read the trip
// before the owner revoked the link could land after a newer load
// saw the revocation and resurrect driver/live-location data until
// the next poll. Contract: latest-started load wins, retry goes
// through the poller trigger (immediate, or one queued follow-up
// while a run is in flight; backoff reset by runNow).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/trips/track/page.tsx", import.meta.url),
  "utf8",
);

test("load is sequence-guarded after the RPC", () => {
  assert.match(page, /const loadSeqRef = useRef\(0\)/);
  assert.match(page, /const seq = \+\+loadSeqRef\.current/);
  const rpcAt = page.indexOf('db.rpc("get_shared_trip"');
  const guardAt = page.indexOf("if (seq !== loadSeqRef.current)");
  const setTripAt = page.indexOf("setTrip(row as SharedTrip)");
  assert.ok(rpcAt !== -1 && guardAt > rpcAt, "guard must follow the RPC");
  assert.ok(setTripAt > guardAt, "guard must precede setTrip");
});

test("retry uses the poller trigger, never a direct load", () => {
  assert.match(page, /onClick=\{\(\) => trigger\(\)\}/);
  assert.doesNotMatch(page, /void load\(\)/);
  // Polling cadence and token gate unchanged.
  assert.match(page, /usePolling\(load, \{ intervalMs: 15_000 \}\)/);
  assert.match(page, /\^\[0-9a-f\]\{48\}\$/);
});

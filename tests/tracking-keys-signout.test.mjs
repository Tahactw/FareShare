// Issue #1352: TripLiveTracking writes cross-tab localStorage keys
// fs-tracking-owner-<tripId> (owner id + heartbeat timestamp) and
// fs-tracking-stop-<tripId> (stop timestamp). The tripId is in the
// key name itself, so the keys reveal which trip this device tracked
// even after the claim value expires. Every sign-out / account-switch
// path must prefix-sweep both key families alongside the named
// fareshare_* purges. The sweep must collect keys before removing
// them (removing while iterating localStorage by index skips keys),
// and signed-in cross-tab ownership/stop signaling stays untouched:
// sign-out is the boundary, not sign-in.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const SIGN_OUT_FILES = [
  ["profile", "src/app/profile/page.tsx"],
  ["auth/callback", "src/app/auth/callback/page.tsx"],
  ["onboarding", "src/app/onboarding/page.tsx"],
];

test("every sign-out path prefix-sweeps fs-tracking-owner-*/fs-tracking-stop-*", () => {
  for (const [name, path] of SIGN_OUT_FILES) {
    const source = read(path);
    const signOuts = (source.match(/\.signOut\(\)/g) ?? []).length;
    assert.ok(signOuts > 0, `${name}: expected a signOut call`);
    for (const prefix of ["fs-tracking-owner-", "fs-tracking-stop-"]) {
      const sweeps = (
        source.match(new RegExp(`startsWith\\("${prefix}"\\)`, "g")) ?? []
      ).length;
      assert.ok(
        sweeps >= signOuts,
        `${name}: ${signOuts} signOut call(s) but only ${sweeps} prefix sweep(s) of ${prefix}*`,
      );
    }
    // Collect-then-remove: each sweep enumerates localStorage by
    // index and removes the collected keys afterwards.
    const enumerations = (
      source.match(/window\.localStorage\.key\(i\)/g) ?? []
    ).length;
    assert.ok(
      enumerations >= signOuts,
      `${name}: ${signOuts} signOut call(s) but only ${enumerations} localStorage enumeration(s) for the prefix sweep`,
    );
  }
});

test("TripLiveTracking cross-tab signaling stays intact for active sessions", () => {
  const tracking = read("src/components/TripLiveTracking.tsx");
  assert.match(
    tracking,
    /const claimKey = `fs-tracking-owner-\$\{tripId\}`;/,
    "owner claim key must stay as-is during an active session",
  );
  assert.match(
    tracking,
    /const stopKey = `fs-tracking-stop-\$\{tripId\}`;/,
    "stop signal key must stay as-is during an active session",
  );
  assert.match(
    tracking,
    /window\.localStorage\.setItem\(stopKey, String\(Date\.now\(\)\)\)/,
    "cross-tab stop signaling must stay intact",
  );
});

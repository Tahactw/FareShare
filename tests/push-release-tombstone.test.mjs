// Issue #1361: the push-release tombstone (fareshare_push_released)
// is a 10-second anti-auto-reclaim marker written during sign-out.
// It used to store the raw push endpoint + user id, and the read
// path returned false for expired / malformed / foreign values
// without deleting the key; the only removal was an explicit push
// claim. On a shared device where the next person never enables
// push (or has no browser subscription to claim), the previous
// account's endpoint + user id stayed in localStorage indefinitely.
//
// The tombstone must therefore:
// - store only a hash of endpoint+userId, never the raw values;
// - be deleted when read after expiry, and on malformed values;
// - still block an auto-claim while fresh and matching;
// - be pruned by currentPushState even when there is no browser
//   subscription to claim (that path never reaches the read);
// - still be cleared by an explicit claim.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const push = readFileSync(
  new URL("../src/lib/push.ts", import.meta.url),
  "utf8",
);

// Slice one top-level function out of the module so assertions bind
// to that function, not to incidental matches elsewhere in the file.
function functionSlice(name) {
  const start = push.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `expected ${name} in src/lib/push.ts`);
  const next = push.indexOf("\nfunction ", start + 1);
  const nextAsync = push.indexOf("\nasync function ", start + 1);
  const nextExport = push.indexOf("\nexport ", start + 1);
  const ends = [next, nextAsync, nextExport].filter((i) => i > start);
  return push.slice(start, ends.length ? Math.min(...ends) : undefined);
}

test("tombstone stores a hash, never the raw endpoint or user id", () => {
  const write = functionSlice("writePushReleaseTombstone");
  assert.match(
    write,
    /JSON\.stringify\(\{ hash, at(?:: [^}]+)? \}\)/,
    "write must persist only { hash, at }",
  );
  assert.doesNotMatch(
    push,
    /JSON\.stringify\(\{ endpoint/,
    "no code path may persist the raw endpoint",
  );
  assert.match(
    push,
    /crypto\.subtle\.digest\(\s*"SHA-256"/,
    "hash must be SHA-256 via crypto.subtle",
  );
});

test("expired or malformed tombstone is deleted on read; fresh match still blocks", () => {
  const blocks = functionSlice("pushReleaseTombstoneBlocksClaim");
  assert.match(
    blocks,
    /age >= 0 && age < PUSH_RELEASE_TOMBSTONE_MAX_AGE_MS/,
    "fresh matching tombstone must still block the auto-claim",
  );
  const clears = (blocks.match(/clearPushReleaseTombstone\(\)/g) ?? [])
    .length;
  assert.ok(
    clears >= 2,
    `read path must delete expired and malformed values (found ${clears} clear call(s))`,
  );
  assert.match(
    blocks,
    /tombstoneAgeState\(tombstone\.at\)/,
    "read path must classify expiry so the key can be deleted",
  );
  const ageState = functionSlice("tombstoneAgeState");
  assert.match(
    ageState,
    /age >= PUSH_RELEASE_TOMBSTONE_MAX_AGE_MS/,
    "expiry must be checked explicitly against the max age",
  );
});

test("currentPushState prunes an expired tombstone even with no subscription", () => {
  const prune = functionSlice("prunePushReleaseTombstone");
  assert.match(
    prune,
    /clearPushReleaseTombstone\(\)/,
    "prune must remove the key",
  );
  assert.match(
    prune,
    /tombstoneAgeState\(tombstone\.at\) !== "fresh"/,
    "prune must respect the fresh window",
  );
  const current = push.slice(push.indexOf("export async function currentPushState"));
  assert.match(
    current,
    /prunePushReleaseTombstone\(\)/,
    "currentPushState must prune before any no-subscription return",
  );
});

test("explicit claim still clears the tombstone", () => {
  assert.match(
    push,
    /if \(explicit\) \{\s*clearPushReleaseTombstone\(\);/,
    "explicit claim must clear the tombstone",
  );
});

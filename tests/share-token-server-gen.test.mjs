// Trip share_token is server-generated: the column DEFAULT is
// encode(gen_random_bytes(16), 'hex'), guard_trip_write overwrites
// NEW.share_token on every insert before the admin/service bypass,
// and chk_trips_share_token_format pins 32 lowercase hex. Clients
// never read it back (INSERT-only privilege, legacy RPC revoked),
// so the client-side randomShareToken() helpers in commute/new and
// matches (randomUUID, with a predictable share-<ts>-<Math.random>
// fallback that would fail the format CHECK without the guard
// overwrite) were dead code sending a value the server discards.
// Real inserts must omit share_token; preview local objects keep
// their literal placeholder.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const commute = read("src/app/commute/new/page.tsx");
const matches = read("src/app/matches/page.tsx");

test("no client share-token generation in trip-creation surfaces", () => {
  for (const src of [commute, matches]) {
    assert.doesNotMatch(src, /randomShareToken/);
    assert.doesNotMatch(src, /Math\.random/);
    for (const m of src.match(/share_token:\s*[^,\n]+/g) ?? []) {
      assert.equal(m, "share_token: 'preview-share-token'");
    }
  }
});

test("all four real inserts note the server-generated omission", () => {
  const note =
    /share_token omitted: server-generated \(guard_trip_write \+ column DEFAULT\)/g;
  assert.equal(commute.match(note)?.length, 2);
  assert.equal(matches.match(note)?.length, 2);
});

test("server generation + format CHECK migrations stay in place", () => {
  const serverGen = read(
    "migrations/20261217093000_trip_pin_share_token_server_gen.sql",
  );
  assert.match(
    serverGen,
    /NEW\.share_token := encode\(extensions\.gen_random_bytes\(16\), 'hex'\)/,
  );
  const format = read("migrations/20261219550000_trip_share_token_format.sql");
  assert.match(format, /chk_trips_share_token_format/);
  assert.match(format, /\^\[0-9a-f\]\{32\}\$/);
});

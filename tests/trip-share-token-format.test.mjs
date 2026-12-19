// Contract: trips.share_token is always the server-generated
// 32-lowercase-hex form. guard_trip_write generates it on
// insert and pins it on update, clients cannot read it, and
// the legacy lookup RPC is retired -- the migration rotates
// the pre-server-gen client UUID rows and pins the format at
// the table so a bypass write cannot store a guessable token.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219550000_trip_share_token_format.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const retire = read("migrations/20261218290000_retire_dead_legacy_rpcs.sql");

test("legacy tokens rotated before the format CHECK", () => {
  const rotate = migration.indexOf("UPDATE public.trips");
  const check = migration.indexOf("chk_trips_share_token_format");
  assert.ok(rotate >= 0 && check > rotate);
  assert.ok(
    migration.includes(
      "SET share_token = encode(extensions.gen_random_bytes(16), 'hex')",
    ),
  );
  assert.ok(migration.includes("WHERE share_token !~ '^[0-9a-f]{32}$'"));
  assert.ok(migration.includes("CHECK (share_token ~ '^[0-9a-f]{32}$')"));
});

test("server generation and retired RPC are the writer form", () => {
  assert.ok(
    bundle.includes(
      "NEW.share_token := encode(extensions.gen_random_bytes(16), 'hex')",
    ),
  );
  assert.ok(retire.includes("get_trip_by_share_token(TEXT)"));
  assert.ok(retire.includes("FROM PUBLIC, anon, authenticated"));
  assert.ok(bundle.includes("20261219550000_trip_share_token_format"));
  assert.ok(bundle.includes("chk_trips_share_token_format"));
});

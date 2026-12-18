// Contract: dead driver RPCs stay retired. post_driver_offer was
// missed by the departure-room retirement (20261218260000);
// get_my_earnings_totals / list_my_payer_names served the removed
// earnings page. None has a client caller, so EXECUTE must not be
// granted to PUBLIC, anon or authenticated.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218280000_retire_dead_driver_rpcs.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const REVOKES = [
  "REVOKE ALL ON FUNCTION public.post_driver_offer(UUID, INT, NUMERIC)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.get_my_earnings_totals()\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.list_my_payer_names()\n  FROM PUBLIC, anon, authenticated;",
];

test("execute is revoked from public, anon and authenticated", () => {
  for (const revoke of REVOKES) {
    assert.ok(migration.includes(revoke), `migration missing: ${revoke}`);
    assert.ok(
      bundle.includes(revoke),
      `bundle missing revoke — regenerate with node supabase/bundle.mjs --write: ${revoke}`,
    );
  }
  // Revokes must land after the original grants in the bundle, or a
  // fresh install would re-grant after revoking.
  assert.ok(
    bundle.lastIndexOf("post_driver_offer") >
      bundle.indexOf("GRANT EXECUTE ON FUNCTION\n  public.reserve_trip_seat"),
  );
});

test("no client code references the retired RPCs", () => {
  const srcFiles = readdirSync(path.join(root, "src"), {
    recursive: true,
  }).filter((f) => /\.(tsx?|jsx?)$/.test(f));
  assert.ok(srcFiles.length > 50, "src census unexpectedly small");
  const banned = [
    "post_driver_offer",
    "get_my_earnings_totals",
    "list_my_payer_names",
  ];
  for (const file of srcFiles) {
    const text = read(path.join("src", file));
    for (const name of banned) {
      assert.ok(
        !text.includes(name),
        `${file} still references the retired RPC (${name})`,
      );
    }
  }
});

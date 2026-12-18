// Contract: dead legacy RPCs stay retired. get_trip_by_share_token
// was replaced by the revocable family-share links (get_shared_trip,
// 20261218170000); board_trip_with_pin is the boolean wrapper the
// meetup client no longer calls (board_trip_with_pin_status only).
// Neither has a client or internal SQL caller, so EXECUTE must not
// be granted to PUBLIC, anon or authenticated.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218290000_retire_dead_legacy_rpcs.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const REVOKES = [
  "REVOKE ALL ON FUNCTION public.get_trip_by_share_token(TEXT)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.board_trip_with_pin(UUID, TEXT)\n  FROM PUBLIC, anon, authenticated;",
];

test("execute is revoked from public, anon and authenticated", () => {
  for (const revoke of REVOKES) {
    assert.ok(migration.includes(revoke), `migration missing: ${revoke}`);
    assert.ok(
      bundle.includes(revoke),
      `bundle missing revoke — regenerate with node supabase/bundle.mjs --write: ${revoke}`,
    );
  }
});

test("no client code calls the retired RPCs", () => {
  const srcFiles = readdirSync(path.join(root, "src"), {
    recursive: true,
  }).filter((f) => /\.(tsx?|jsx?)$/.test(f));
  assert.ok(srcFiles.length > 50, "src census unexpectedly small");
  for (const file of srcFiles) {
    const text = read(path.join("src", file));
    assert.ok(
      !text.includes("get_trip_by_share_token"),
      `${file} still references the retired RPC (get_trip_by_share_token)`,
    );
    // The status RPC is the live boarding entry point; only a bare
    // boolean-wrapper call is banned.
    assert.ok(
      !/rpc\(\s*["']board_trip_with_pin["']/.test(text),
      `${file} still calls the retired boolean board_trip_with_pin`,
    );
  }
});

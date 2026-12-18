// Revoke share-link concurrency lock (Agent 2, issue #951,
// 2026-12-18).
//
// 20261218340000 serialized send_trip_sos and
// create_trip_share_link per (caller, trip), but
// revoke_trip_share_link took no lock: a revoke racing a parallel
// create (second tab / direct API) misses the concurrently
// inserted link -- its UPDATE snapshot predates that row -- and
// returns while the new link stays live, even though the UI then
// shows the revoked state. Migration 20261218360000 adds the same
// advisory xact lock to revoke_trip_share_link. No database
// connection; live behavior is verified with rollback probes when
// it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read("migrations/20261218360000_revoke_share_link_lock.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const lock =
  "PERFORM pg_advisory_xact_lock(hashtext(v_caller), hashtext(p_trip_id::text));";

function lastRevokeBody(source) {
  const fn = "CREATE OR REPLACE FUNCTION public.revoke_trip_share_link(p_trip_id UUID)";
  const start = source.lastIndexOf(fn);
  assert.ok(start >= 0, "missing revoke_trip_share_link definition");
  return source.slice(start, source.indexOf("$$;", start));
}

test("revoke takes the per-(caller, trip) advisory lock before revoking", () => {
  const body = lastRevokeBody(sql);
  const authAt = body.indexOf("'unauthorized'");
  const lockAt = body.indexOf(lock);
  const updateAt = body.indexOf("UPDATE public.trip_share_links");
  assert.ok(authAt >= 0, "auth check missing");
  assert.ok(lockAt > authAt, "lock must land after the auth check");
  assert.ok(updateAt > lockAt, "lock must land before the revoke UPDATE");
  // Same lock key as create_trip_share_link (20261218340000), so
  // create and revoke for one (caller, trip) actually serialize.
  const createSql = read(
    "migrations/20261218340000_safety_rpc_concurrency_locks.sql",
  );
  assert.ok(createSql.includes(lock), "create lock key must match revoke");
});

test("revoke body keeps its original invariants and grants", () => {
  for (const needle of [
    "SECURITY DEFINER",
    "SET revoked_at = now()",
    "AND created_by = v_caller",
    "AND revoked_at IS NULL",
    "RETURN v_count > 0",
    "REVOKE ALL ON FUNCTION public.revoke_trip_share_link(UUID)\n  FROM PUBLIC, anon;",
    "GRANT EXECUTE ON FUNCTION public.revoke_trip_share_link(UUID)\n  TO authenticated;",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
  }
});

test("bundle carries the locked revoke as the last definition", () => {
  const body = lastRevokeBody(bundle);
  assert.ok(body.includes(lock), "bundle's last revoke is missing the lock");
});

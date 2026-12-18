// Safety RPC concurrency locks (remy-work 2026-12-18 17:29).
//
// send_trip_sos deduped repeat taps within 2 minutes by
// SELECT-then-INSERT with no lock, and create_trip_share_link
// revoked-then-inserted (rotation) with no lock and a non-unique
// live-link index. Parallel direct-API calls bypassed both: SOS
// flood of critical reports + admin push, and multiple
// simultaneously-live share links despite rotation. Migration
// 20261218340000 serializes both RPCs per (caller, trip) with an
// advisory xact lock (PIN-board pattern). No database connection;
// live behavior is verified with rollback probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read("migrations/20261218340000_safety_rpc_concurrency_locks.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("both safety RPCs take the per-(caller, trip) advisory lock", () => {
  const lock =
    "PERFORM pg_advisory_xact_lock(hashtext(v_caller), hashtext(p_trip_id::text));";
  assert.equal(sql.split(lock).length - 1, 2, "migration must lock both RPCs");
  assert.ok(bundle.includes(lock), "bundle missing advisory lock");

  for (const fn of [
    "CREATE OR REPLACE FUNCTION public.create_trip_share_link(p_trip_id UUID)",
    "CREATE OR REPLACE FUNCTION public.send_trip_sos(",
  ]) {
    const start = sql.indexOf(fn);
    assert.ok(start >= 0, `missing ${fn}`);
    const body = sql.slice(start, sql.indexOf("$$;", start));
    // Lock lands after the auth check and before any read/write that
    // the race exploited (membership read, dedupe SELECT, revoke).
    const authAt = body.indexOf("'unauthorized'");
    const lockAt = body.indexOf(lock);
    assert.ok(authAt >= 0 && lockAt > authAt, `${fn}: lock after auth check`);
    for (const raced of [
      "trip_share_caller_is_member",
      "SET revoked_at = now()",
      "category = 'sos'",
      "INSERT INTO public.safety_reports",
      "INSERT INTO public.trip_share_links",
    ]) {
      const at = body.indexOf(raced);
      if (at >= 0) assert.ok(lockAt < at, `${fn}: lock before ${raced}`);
    }
  }
});

test("RPC bodies keep their original invariants and grants", () => {
  for (const needle of [
    "not_trip_member",
    "trip_not_active",
    "interval '12 hours'",
    "encode(extensions.digest(v_token, 'sha256'), 'hex')",
    "created_at > now() - interval '2 minutes'",
    "'critical'",
    "notify_push",
    "REVOKE ALL ON FUNCTION public.create_trip_share_link(UUID)\n  FROM PUBLIC, anon;",
    "GRANT EXECUTE ON FUNCTION public.create_trip_share_link(UUID)\n  TO authenticated;",
    "REVOKE ALL ON FUNCTION public.send_trip_sos(UUID, DOUBLE PRECISION, DOUBLE PRECISION)\n  FROM PUBLIC, anon;",
    "GRANT EXECUTE ON FUNCTION public.send_trip_sos(UUID, DOUBLE PRECISION, DOUBLE PRECISION)\n  TO authenticated;",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
});

// Storage quota concurrency lock (pr-watch 2026-12-18 18:55).
//
// storage_quota_ok counted/summed existing objects with no lock,
// so parallel uploads each saw only committed objects and blew
// past the 25-object / 120MB per-user caps. Migration
// 20261218380000 takes a per-user advisory xact lock before the
// count; quota numbers and the settled-retention exclusion are
// unchanged. No database connection; live behavior is verified
// with rollback probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read("migrations/20261218380000_storage_quota_lock.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const storage = read("supabase/02_storage.sql");

const LOCK = "hashtext('fareshare_storage_quota:' || auth.uid()::text)";

test("quota locks per user before counting, caps unchanged", () => {
  const body = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.storage_quota_ok"));
  const mismatchAt = body.indexOf("IS DISTINCT FROM auth.uid()::text");
  const lockAt = body.indexOf(LOCK);
  const countAt = body.indexOf("count(*) AS other_count");
  assert.ok(mismatchAt >= 0, "folder-mismatch guard kept");
  assert.ok(lockAt > mismatchAt, "lock after mismatch guard");
  assert.ok(countAt > lockAt, "lock before quota count");
  assert.ok(body.includes("LANGUAGE plpgsql"), "plpgsql for sequential lock+count");
  assert.ok(body.includes("VOLATILE"), "volatile: advisory lock side effect");
  for (const needle of [
    "other_count < 25",
    "other_bytes + new_size <= 120 * 1024 * 1024",
    "15728640::bigint",
    "ds.status IN ('active', 'expired', 'cancelled', 'rejected')",
    "vs.status <> 'pending'",
    "REVOKE ALL ON FUNCTION public.storage_quota_ok(TEXT, JSONB) FROM PUBLIC, anon",
    "GRANT EXECUTE ON FUNCTION public.storage_quota_ok(TEXT, JSONB) TO authenticated",
  ]) {
    assert.ok(body.includes(needle), `migration missing ${needle}`);
  }
  assert.ok(bundle.includes(LOCK), "bundle missing storage quota lock");
  assert.ok(storage.includes(LOCK), "02_storage.sql missing storage quota lock");
});

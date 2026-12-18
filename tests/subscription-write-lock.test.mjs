// Subscription write serialization (pr-watch 2026-12-18 20:25).
//
// guard_driver_subscription_write checked-then-wrote with no lock:
// INSERT and proof (re)submit reject while a cancel_requested row
// exists and the cancel cascade closes pending future renewals, but
// a parallel insert/resubmit racing the cancel saw no
// cancel_requested row while the cascade could not see the
// uncommitted renewal — both committed, leaving a live
// proof_submitted renewal behind an unresolved refund. Migration
// 20261218420000 takes a per-owner advisory xact lock on both the
// INSERT and UPDATE paths. No database connection; live behavior is
// verified with rollback probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read("migrations/20261218420000_subscription_write_lock.sql");
const bundle = read("supabase/01_schema_bundle.sql");

const INSERT_LOCK =
  "hashtext('fareshare_driver_subscription:' || NEW.user_id)";
const UPDATE_LOCK =
  "hashtext('fareshare_driver_subscription:' || OLD.user_id)";

test("insert locks per owner before the cancel-pending check", () => {
  const lockAt = sql.indexOf(INSERT_LOCK);
  const cancelCheckAt = sql.indexOf("'subscription_cancel_pending'");
  const userResolveAt = sql.indexOf(
    "NEW.user_id := public.current_auth_user_id();",
  );
  assert.ok(lockAt >= 0, "insert lock present");
  assert.ok(userResolveAt >= 0 && lockAt > userResolveAt,
    "lock after user_id resolution");
  assert.ok(cancelCheckAt > lockAt, "lock before cancel check");
  assert.ok(bundle.includes(INSERT_LOCK), "bundle missing insert lock");
});

test("update locks per owner before admin/driver branches", () => {
  const lockAt = sql.indexOf(UPDATE_LOCK);
  const adminAt = sql.indexOf("IF public.current_user_is_admin() THEN");
  const cascadeAt = sql.indexOf("status IN ('awaiting_payment', 'proof_submitted')");
  assert.ok(lockAt >= 0, "update lock present");
  assert.ok(adminAt > lockAt, "lock before admin branch");
  assert.ok(cascadeAt > lockAt, "lock before cancel cascade");
  assert.ok(bundle.includes(UPDATE_LOCK), "bundle missing update lock");
});

test("guard invariants kept: bypass, 200 EGP, no commission", () => {
  for (const needle of [
    "'postgres', 'service_role'",
    "NEW.amount_egp := 200;",
    "pg_trigger_depth() = 1",
    "refund_proof_required",
  ]) {
    assert.ok(sql.includes(needle), `guard missing ${needle}`);
  }
});

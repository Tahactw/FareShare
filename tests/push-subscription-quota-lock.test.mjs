// Push subscription quota concurrency lock (remy-work 2026-12-18
// 18:29).
//
// The 10-endpoints-per-user push quota was SELECT-count-then-
// INSERT with no lock in both claim_push_subscription and
// guard_push_subscription_write, so a parallel burst registered
// unbounded endpoints and every notification fanned out to all
// of them. claim also checked the endpoint rebind keys only
// when its SELECT found a row, so two parallel first-time
// claims of one endpoint skipped the check and the conflict
// update rebound it. Migration 20261218370000 serializes the
// quota per user (same key in RPC and guard) and the rebind
// check per endpoint. No database connection; live behavior is
// verified with rollback probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read(
  "migrations/20261218370000_push_subscription_quota_lock.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const USER_LOCK =
  "hashtext('fareshare_push_subscription_quota:' || v_uid)";
const GUARD_LOCK =
  "hashtext('fareshare_push_subscription_quota:' || NEW.user_id)";
const ENDPOINT_LOCK = "hashtext('fareshare_push_endpoint:' || p_endpoint)";

function bodyOf(source, fn) {
  const start = source.indexOf(fn);
  assert.ok(start >= 0, `missing ${fn}`);
  return source.slice(start, source.indexOf("$$;", start));
}

test("claim locks per user and per endpoint before counting", () => {
  const body = bodyOf(sql, "CREATE OR REPLACE FUNCTION public.claim_push_subscription(");
  const userLockAt = body.indexOf(USER_LOCK);
  const endpointLockAt = body.indexOf(ENDPOINT_LOCK);
  const capAt = body.indexOf("WHERE user_id = v_uid) >= 10");
  const existingAt = body.indexOf("SELECT * INTO v_existing");
  assert.ok(userLockAt >= 0, "user quota lock present");
  assert.ok(endpointLockAt > userLockAt, "endpoint lock after user lock");
  assert.ok(capAt > endpointLockAt, "locks before quota count");
  assert.ok(existingAt > endpointLockAt, "endpoint lock before rebind check");
  for (const needle of [
    "push_endpoint_allowed(p_endpoint)",
    "v_existing.p256dh <> p_p256dh",
    "ON CONFLICT (endpoint) DO UPDATE",
  ]) {
    assert.ok(body.includes(needle), `claim missing ${needle}`);
  }
  assert.ok(bundle.includes(USER_LOCK), "bundle missing claim user lock");
  assert.ok(bundle.includes(ENDPOINT_LOCK), "bundle missing endpoint lock");
});

test("guard locks per user before counting, bypass kept", () => {
  const body = bodyOf(sql, "CREATE OR REPLACE FUNCTION public.guard_push_subscription_write()");
  const bypassAt = body.indexOf("'postgres', 'service_role'");
  const lockAt = body.indexOf(GUARD_LOCK);
  const capAt = body.indexOf("WHERE user_id = NEW.user_id) >= 10");
  assert.ok(bypassAt >= 0, "privileged bypass kept");
  assert.ok(lockAt > bypassAt, "lock after bypass");
  assert.ok(capAt > lockAt, "lock before quota count");
  for (const needle of ["push_subscription_quota", "invalid_push_subscription"]) {
    assert.ok(body.includes(needle), `guard missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
  assert.ok(bundle.includes(GUARD_LOCK), "bundle missing guard lock");
});

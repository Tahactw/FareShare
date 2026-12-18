// Contract: trigger functions must not be directly executable by
// PUBLIC/anon/authenticated (trigger firing does not check the
// invoking user's EXECUTE privilege; 25 trigger functions already
// run owner-only in production), and the RLS helper RPCs must not
// be executable by PUBLIC/anon while authenticated keeps them
// (policies and guards call them as the invoking user).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218540000_revoke_trigger_function_execute.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const TRIGGER_FUNCTIONS = [
  "guard_driver_subscription_write",
  "guard_intent_insert",
  "guard_notification_update",
  "guard_participant_insert",
  "guard_participant_update",
  "guard_push_subscription_write",
  "guard_room_creation_rate",
  "guard_room_message_insert",
  "guard_safety_report_insert",
  "guard_safety_report_update",
  "guard_settlement_insert",
  "guard_trip_delete",
  "guard_trip_message_insert",
  "guard_trip_write",
  "guard_user_block_insert",
  "guard_verification_insert",
  "notify_settlement_dispute",
  "push_on_driver_status",
  "push_on_driver_subscription",
  "server_ts_insert",
  "server_ts_insert_updated",
  "server_ts_participant_update",
  "server_ts_settlement_insert",
  "server_ts_settlement_update",
  "server_ts_update_pin",
  "server_ts_update_pin_updated",
  "touch_trip_live_position",
  "trip_host_on_insert",
];

const HELPERS = [
  "public.current_auth_user_id()",
  "public.current_user_is_admin()",
  "public.current_user_is_verified()",
];

test("migration revokes trigger EXECUTE from PUBLIC, anon, authenticated", () => {
  for (const fn of TRIGGER_FUNCTIONS) {
    assert.ok(migration.includes(`public.${fn}()`), `missing ${fn}`);
  }
  assert.ok(migration.includes("FROM PUBLIC, anon, authenticated;"));
});

test("helpers lose PUBLIC EXECUTE; anon/authenticated keep it", () => {
  for (const fn of HELPERS) {
    assert.ok(migration.includes(fn), `missing ${fn}`);
  }
  assert.ok(migration.includes("FROM PUBLIC;"));
  // The helper revoke must not strip anon or authenticated: 47
  // {public}-role RLS policies are evaluated for anon callers
  // too, and revoking anon EXECUTE aborts anon public reads
  // (probe-proven 2026-12-19).
  const helperBlock = migration.slice(
    migration.lastIndexOf("REVOKE EXECUTE ON FUNCTION"),
  );
  assert.ok(!helperBlock.includes("anon"));
  assert.ok(!helperBlock.includes("authenticated"));
});

test("migration grants nothing and touches no service_role", () => {
  assert.ok(!migration.includes("GRANT"));
  assert.ok(!migration.includes("service_role;"));
  assert.ok(!/FROM[^;]*service_role/.test(migration));
});

test("bundle carries the revokes", () => {
  assert.ok(
    bundle.includes("20261218540000_revoke_trigger_function_execute.sql"),
  );
  assert.ok(bundle.includes("FROM PUBLIC, anon, authenticated;"));
});

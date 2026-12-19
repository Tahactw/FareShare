// Contract: server-maintained lifecycle stamps never predate row
// creation — subscription submitted/reviewed/cancel/refund stamps
// (guard-normalized to now()/OLD/NULL), share-link revoked_at
// (RPC-stamped), and updated_at on the server_ts/waitlist-RPC
// tables — so a guard/RPC edit cannot store pre-creation stamps
// that break admin-queue and freshness ordering.
// trips.updated_at is deliberately excluded (client-sent on the
// summary screen, not overwritten by guard_trip_write on UPDATE).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219090000_lifecycle_stamp_order_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const CONSTRAINTS = [
  "chk_subscriptions_stamps_after_created",
  "chk_share_links_revoked_after_created",
  "chk_push_subscriptions_updated_after_created",
  "chk_settlements_updated_after_created",
  "chk_user_profiles_updated_after_created",
  "chk_waitlist_updated_after_created",
];

test("migration adds all six lifecycle-stamp CHECKs idempotently", () => {
  for (const name of CONSTRAINTS) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
  }
});

test("every subscription lifecycle stamp is floored at created_at", () => {
  for (const col of [
    "submitted_at",
    "reviewed_at",
    "cancel_requested_at",
    "refund_sent_at",
    "cancelled_at",
    "refund_received_at",
    "refund_disputed_at",
    "updated_at",
  ]) {
    assert.ok(migration.includes(`${col} >= created_at`), col);
  }
  assert.ok(migration.includes("revoked_at >= created_at"));
});

test("trips.updated_at stays excluded (client-sent, clock skew)", () => {
  assert.ok(!migration.includes("ALTER TABLE public.trips"));
});

test("bundle carries all six constraints", () => {
  for (const name of CONSTRAINTS) {
    assert.ok(bundle.includes(name), `bundle missing ${name}`);
  }
});

// Contract: own-subscription history (eq user_id, order created_at
// desc, limit 4 on home/profile/driver-vehicles) has a plain
// (user_id, created_at DESC) index -- the partial pending/month
// uniques cannot serve all-status history -- plus the FK-lookup
// indexes the audit found missing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218490000_subscription_history_indexes.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const INDEXES = [
  "idx_driver_subscriptions_user_created",
  "idx_settlements_payer_created",
  "idx_safety_reports_trip_created",
  "idx_safety_reports_reported_created",
  "idx_trip_live_positions_user",
  "idx_trip_waitlist_intent",
];

test("migration creates every index idempotently", () => {
  for (const name of INDEXES) {
    assert.ok(
      migration.includes(`CREATE INDEX IF NOT EXISTS ${name}`),
      name,
    );
  }
  assert.ok(
    migration.includes(
      "ON public.driver_subscriptions (user_id, created_at DESC)",
    ),
  );
});

test("bundle carries the indexes", () => {
  for (const name of INDEXES) {
    assert.ok(bundle.includes(name), name);
  }
});

test("client history query shape the index serves still exists", () => {
  const home = read("src/app/home/HomeClient.tsx");
  assert.ok(home.includes('.from("driver_subscriptions")'));
  assert.ok(home.includes('.eq("user_id", profile.user_id)'));
});

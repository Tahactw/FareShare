// Contract: server-maintained timestamp pairs carry table-level
// CHECKs — subscription period paired and ordered, share-link
// expiry inside Taha's 12-hour window, server-stamped event times
// never before row creation — so a guard/RPC edit cannot store an
// unpaired/inverted subscription period, a permanent family
// tracking link, or pre-creation event stamps.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219080000_timestamp_order_checks.sql");
const bundle = read("supabase/01_schema_bundle.sql");

const CONSTRAINTS = [
  "chk_subscriptions_period_paired",
  "chk_subscriptions_period_order",
  "chk_share_links_expiry_window",
  "chk_safety_reviewed_after_created",
  "chk_settlements_events_after_created",
  "chk_participants_events_after_created",
  "chk_waitlist_offer_after_created",
];

test("migration adds all seven timestamp CHECKs idempotently", () => {
  for (const name of CONSTRAINTS) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
  }
});

test("share-link expiry is capped at the 12-hour family-link window", () => {
  assert.ok(
    migration.includes("expires_at <= created_at + interval '12 hours'"),
  );
  assert.ok(migration.includes("expires_at > created_at"));
});

test("subscription period is paired and ordered", () => {
  assert.ok(
    migration.includes("CHECK ((starts_at IS NULL) = (expires_at IS NULL))"),
  );
  assert.ok(migration.includes("CHECK (expires_at > starts_at)"));
});

test("bundle carries all seven constraints", () => {
  for (const name of CONSTRAINTS) {
    assert.ok(bundle.includes(name), `bundle missing ${name}`);
  }
});

// Contract: lifecycle statuses stay paired with their stamps —
// cancelled participants carry cancelled_at (and only they do),
// offered waitlist rows carry offer_expires_at (and only they
// do), and settlement pending/payer_sent/settled match the
// paid/confirmed stamps. Writers already maintain this; the
// table CHECKs keep a guard bypass/replacement from storing a
// stamp-less cancellation, a never-expiring offer, or a settled
// row nobody confirmed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219130000_status_stamp_coherence_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("participant cancelled status pairs with cancelled_at", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_participants_cancelled_stamp",
    ),
  );
  assert.ok(
    migration.includes(
      "CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))",
    ),
  );
});

test("waitlist offered status pairs with offer_expires_at", () => {
  assert.ok(
    migration.includes("DROP CONSTRAINT IF EXISTS chk_waitlist_offer_expiry"),
  );
  assert.ok(
    migration.includes(
      "CHECK ((status = 'offered') = (offer_expires_at IS NOT NULL))",
    ),
  );
});

test("settlement statuses match paid/confirmed stamps", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_settlements_status_stamps",
    ),
  );
  assert.ok(migration.includes("status <> 'pending'"));
  assert.ok(migration.includes("status <> 'payer_sent'"));
  assert.ok(migration.includes("status <> 'settled'"));
  assert.ok(migration.includes("payer_marked_paid_at IS NOT NULL"));
  assert.ok(migration.includes("payee_confirmed_at IS NOT NULL"));
});

test("bundle carries all three constraints", () => {
  assert.ok(bundle.includes("chk_participants_cancelled_stamp"));
  assert.ok(bundle.includes("chk_waitlist_offer_expiry"));
  assert.ok(bundle.includes("chk_settlements_status_stamps"));
});

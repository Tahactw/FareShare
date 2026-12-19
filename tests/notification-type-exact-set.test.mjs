// Contract: notifications.type is pinned to exactly the set
// notify_push's live callers pass (plus its 'general' default).
// It was the only enum-like text column in public without a
// value-set CHECK -- length cap only -- so a bypass write or
// caller typo could store a type nothing recognises.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219430000_notification_type_exact_set.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const inbox = read("migrations/20261211103000_notifications_inbox.sql");

const TYPES = [
  "general",
  "full", "join", "left", "admin_transfer", "chat",
  "activated", "rejected", "new_student", "driver",
  "subscription", "subscription_renewal",
  "trip_cancelled", "trip_removed", "waitlist_offer", "sos",
  "settlement_disputed", "settlement_resolved",
  "settlement_dispute_withdrawn",
];

test("notify_push default type is in the pinned set", () => {
  assert.ok(inbox.includes("p_type TEXT DEFAULT 'general'"));
  assert.ok(TYPES.includes("general"));
});

test("notifications.type exact-set CHECK pinned", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_notifications_type_exact"));
  for (const t of TYPES) {
    assert.ok(migration.includes(`'${t}'`), `missing type ${t}`);
  }
  assert.ok(bundle.includes("20261219430000_notification_type_exact_set"));
  assert.ok(bundle.includes("chk_notifications_type_exact"));
});

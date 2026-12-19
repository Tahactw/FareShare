// Contract: subscription_renewal_reminders.user_id must be
// the owner of its subscription. The sole writer copied both
// from the same driver_subscriptions row, but the table FKs
// were single-column, so a bypass write could attach one
// driver's subscription to another user's reminder -- and
// UNIQUE (subscription_id, event) would then suppress the
// real driver's renewal reminder for that cycle.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219460000_reminder_owner_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const writer = read(
  "migrations/20261218200000_renewal_reminder_copy_accuracy.sql",
);

test("writer copies subscription and owner from the same row", () => {
  assert.ok(writer.includes("s.id AS subscription_id"));
  assert.ok(writer.includes("s.user_id,"));
  assert.ok(
    writer.includes("(v_row.subscription_id, v_row.user_id,"),
  );
});

test("composite reminder-owner FK pinned, cascade preserved", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT driver_subscriptions_id_user_id_key",
    ),
  );
  assert.ok(migration.includes("UNIQUE (id, user_id)"));
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT subscription_renewal_reminders_owner_fkey",
    ),
  );
  assert.ok(
    migration.includes("FOREIGN KEY (subscription_id, user_id)"),
  );
  assert.ok(
    migration.includes(
      "REFERENCES public.driver_subscriptions(id, user_id)",
    ),
  );
  assert.ok(migration.includes("ON DELETE CASCADE"));
  assert.ok(bundle.includes("20261219460000_reminder_owner_coherence"));
  assert.ok(
    bundle.includes("subscription_renewal_reminders_owner_fkey"),
  );
});

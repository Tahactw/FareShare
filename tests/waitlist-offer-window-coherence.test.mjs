// Contract: a waitlist offer is exactly a 90-second seat hold
// at the table, not only in offer_next_waitlisted -- the sole
// 'offered' writer stamps offer_expires_at = now() + 90s with
// updated_at = now() after decrementing seats_available, and
// every other transition clears the expiry. The CHECK keeps a
// postgres/service bypass write from storing an offered row
// that expires years later and holds the seat indefinitely.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219630000_waitlist_offer_window_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("offered waitlist row expires exactly 90s after its update stamp", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_waitlist_offer_window"));
  assert.ok(migration.includes("status <> 'offered'"));
  assert.ok(
    migration.includes(
      "offer_expires_at = updated_at + interval '90 seconds'",
    ),
  );
});

test("bundle carries the waitlist offer-window constraint", () => {
  assert.ok(bundle.includes("chk_waitlist_offer_window"));
});

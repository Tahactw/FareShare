// Contract: text columns bounded only inside guard functions
// (push endpoint/keys, safety description) also carry CHECK
// constraints at exactly the guard bounds, so a guard bypass or
// future guard edit cannot reopen unbounded storage.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261218510000_guard_bound_text_caps.sql");
const bundle = read("supabase/01_schema_bundle.sql");

const CAPS = [
  ["chk_push_subscriptions_endpoint_len",
   "CHECK (endpoint IS NULL OR char_length(endpoint) <= 2000)"],
  ["chk_push_subscriptions_p256dh_len",
   "CHECK (p256dh IS NULL OR char_length(p256dh) <= 500)"],
  ["chk_push_subscriptions_auth_len",
   "CHECK (auth IS NULL OR char_length(auth) <= 500)"],
  ["chk_safety_reports_description_len",
   "CHECK (description IS NULL OR char_length(description) <= 2000)"],
];

test("migration adds every guard-bound cap, NULL allowed", () => {
  for (const [name, check] of CAPS) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
    assert.ok(migration.includes(check), check);
  }
});

test("bundle carries every cap", () => {
  for (const [name] of CAPS) {
    assert.ok(bundle.includes(`ADD CONSTRAINT ${name}`), name);
  }
});

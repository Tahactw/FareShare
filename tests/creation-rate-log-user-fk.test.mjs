// Contract: creation_rate_log.user_id is a real FK to
// user_profiles -- every guard writer logs a profile-backed
// creator, so the ledger must not accept rows for a user who
// does not exist, and a deleted profile takes its ephemeral
// rate-limit rows with it (ON DELETE CASCADE).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219410000_creation_rate_log_user_fk.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const rateLimits = read("migrations/20261211233500_creation_rate_limits.sql");

test("writers log profile-backed creators only", () => {
  assert.ok(rateLimits.includes("check_and_log_creation(NEW.creator_id, 'trip')"));
  assert.ok(rateLimits.includes("check_and_log_creation(NEW.user_id, 'intent')"));
  assert.ok(rateLimits.includes("check_and_log_creation(NEW.admin_user_id, 'room')"));
});

test("creation_rate_log.user_id FK pinned with cascade", () => {
  assert.ok(migration.includes("ADD CONSTRAINT creation_rate_log_user_id_fkey"));
  assert.ok(migration.includes("FOREIGN KEY (user_id)"));
  assert.ok(
    migration.includes(
      "REFERENCES public.user_profiles(user_id) ON DELETE CASCADE",
    ),
  );
  assert.ok(bundle.includes("20261219410000_creation_rate_log_user_fk"));
  assert.ok(bundle.includes("creation_rate_log_user_id_fkey"));
});

// Contract: driver_subscriptions carries no index that is a
// strict prefix of a surviving index with the same predicate.
// The plain proof-key index duplicated the UNIQUE proof-key
// index (one-proof-one-subscription), and (status, created_at)
// is a prefix of the admin-queue (status, created_at, id)
// cursor index. Dropping the duplicates must not drop the
// survivors or the uniqueness they enforce.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219030000_drop_redundant_subscription_indexes.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("migration drops exactly the two redundant indexes", () => {
  const drops = migration.match(/^DROP INDEX .*$/gm) ?? [];
  assert.deepEqual(drops, [
    "DROP INDEX IF EXISTS public.idx_driver_subscriptions_proof_key;",
    "DROP INDEX IF EXISTS public.idx_driver_subscriptions_status_created;",
  ]);
});

test("migration keeps the unique proof-key and cursor indexes", () => {
  assert.ok(!migration.includes("DROP INDEX IF EXISTS public.idx_driver_subscriptions_proof_s3_key"));
  assert.ok(!migration.includes("driver_subscriptions_status_created_id_idx;"));
  // Survivors are still created earlier in the bundle, and the
  // drops land after them in bundle order.
  const uniqueAt = bundle.indexOf(
    "CREATE UNIQUE INDEX idx_driver_subscriptions_proof_s3_key",
  );
  const cursorAt = bundle.indexOf("driver_subscriptions_status_created_id_idx");
  const dropAt = bundle.indexOf(
    "DROP INDEX IF EXISTS public.idx_driver_subscriptions_proof_key;",
  );
  assert.ok(uniqueAt !== -1 && cursorAt !== -1 && dropAt !== -1);
  assert.ok(dropAt > uniqueAt && dropAt > cursorAt);
});

test("client password rule the auth config now mirrors stays 8", () => {
  const auth = read("src/app/auth/AuthClient.tsx");
  const rules = auth.match(/\[\.\.\.password\]\.length < 8/g) ?? [];
  assert.ok(rules.length >= 2, "signup + recovery both enforce 8");
  const docs = read("supabase/MIGRATION.md");
  assert.ok(docs.includes("password minimum length **8**"));
});

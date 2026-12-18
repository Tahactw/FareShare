// Contract: push_subscriptions.user_agent is capped at 300 chars
// (the client slice + claim RPC LEFT cap) on every write path,
// including direct PostgREST inserts/updates the guard missed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261218470000_push_user_agent_cap.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const push = read("src/lib/push.ts");

test("migration adds the 300-char user_agent check, NULL allowed", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_push_subscriptions_user_agent_len",
    ),
  );
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_push_subscriptions_user_agent_len"),
  );
  assert.ok(
    migration.includes(
      "CHECK (user_agent IS NULL OR char_length(user_agent) <= 300)",
    ),
  );
});

test("cap matches the client slice", () => {
  assert.ok(push.includes("navigator.userAgent.slice(0, 300)"));
});

test("bundle carries the constraint", () => {
  const marker = "chk_push_subscriptions_user_agent_len";
  const last = bundle.lastIndexOf(marker);
  assert.ok(last > -1, "constraint present in bundle");
  const tail = bundle.slice(last, last + 300);
  assert.ok(tail.includes("char_length(user_agent) <= 300"));
});

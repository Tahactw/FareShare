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
  // Code-point cap: char_length counts code points, a UTF-16 slice
  // could split a surrogate pair at the boundary (22P02 on insert).
  assert.ok(push.includes("capCodePoints(navigator.userAgent, 300)"));
});

test("bundle carries the constraint", () => {
  const marker = "chk_push_subscriptions_user_agent_len";
  const last = bundle.lastIndexOf(marker);
  assert.ok(last > -1, "constraint present in bundle");
  const tail = bundle.slice(last, last + 300);
  assert.ok(tail.includes("char_length(user_agent) <= 300"));
});

// Contract: direct safety_reports inserts cannot forge SOS rows or
// admin review metadata. SOS goes through send_trip_sos only
// (membership + active-trip + dedupe); reviewed_by/reviewed_at/
// resolution_note are stamped by admin triage, never by the reporter.
// recent_room_message_count stays retired with the departure rooms.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218300000_safety_insert_sos_guard.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const safetyPage = read("src/app/safety/page.tsx");

test("guard rejects direct sos inserts and pins review metadata", () => {
  for (const sql of [migration, bundle]) {
    assert.ok(sql.includes("IF NEW.category = 'sos' THEN"));
    assert.ok(sql.includes("RAISE EXCEPTION 'sos_rpc_only'"));
    assert.ok(sql.includes("NEW.resolution_note := NULL;"));
    assert.ok(sql.includes("NEW.reviewed_by := NULL;"));
    assert.ok(sql.includes("NEW.reviewed_at := NULL;"));
    assert.ok(sql.includes("NEW.status := 'open';"));
  }
});

test("room message counter execute is revoked from clients", () => {
  const revoke =
    "REVOKE ALL ON FUNCTION public.recent_room_message_count(TEXT)\n  FROM PUBLIC, anon, authenticated;";
  assert.ok(migration.includes(revoke), `migration missing: ${revoke}`);
  assert.ok(
    bundle.includes(revoke),
    "bundle missing revoke — regenerate with node supabase/bundle.mjs --write",
  );
});

test("safety client never sends sos or review metadata", () => {
  assert.ok(!safetyPage.includes('"sos"'));
  assert.ok(!safetyPage.includes("reviewed_by"));
  assert.ok(!safetyPage.includes("resolution_note"));
});

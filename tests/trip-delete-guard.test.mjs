// Contract: creator DELETE of a matching trip is orphan cleanup
// only. It must never cascade-erase settlements (payment records),
// active waitlist places, or other members' lobby messages — all
// three FK CASCADE from trips(id). Leave is the exit with history.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218310000_trip_delete_evidence_guard.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("delete guard blocks settlements, active waitlist, others' messages", () => {
  for (const sql of [migration, bundle]) {
    assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.guard_trip_delete()"));
    assert.ok(sql.includes("SELECT 1 FROM public.settlements s"));
    assert.ok(sql.includes("SELECT 1 FROM public.trip_waitlist w"));
    assert.ok(sql.includes("w.status IN ('waiting', 'offered')"));
    assert.ok(sql.includes("SELECT 1 FROM public.trip_messages m"));
    assert.ok(sql.includes("m.sender_id <> OLD.creator_id"));
    assert.ok(sql.includes("RAISE EXCEPTION 'trip_delete_not_allowed'"));
  }
});

test("orphan cleanup stays possible: matching + no active others", () => {
  assert.ok(migration.includes("OLD.status <> 'matching'"));
  assert.ok(migration.includes("tp.status <> 'cancelled'"));
  // SECURITY DEFINER so the EXISTS checks are not blinded by the
  // creator's RLS (trip_waitlist_select_own hides others' rows);
  // bypass keys off JWT claims, not current_user (the owner).
  assert.ok(migration.includes("SECURITY DEFINER"));
  assert.ok(migration.includes("public.current_auth_user_id() IS NULL"));
  assert.ok(bundle.includes("SECURITY DEFINER"));
});

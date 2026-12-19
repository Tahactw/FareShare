// Contract: participant proof stamps match status. Writers
// maintain this (insert guard + reserve reactivation null both
// stamps, self-arrival server-stamps arrived_at, PIN boarding is
// the only boarded writer and requires arrived_meetup, no_show
// flips only confirmed unboarded rows); the table CHECK keeps an
// admin/service write or writer replacement from storing a
// confirmed row with boarding proof, an arrived row with no
// arrival stamp, a boarded row nobody PIN-boarded, or a no_show
// row that had arrived/boarded. completed/cancelled stay free:
// the host completes unboarded, cancelled may carry proof.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219190000_participant_status_stamp_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("pre-arrival and no_show rows carry no proof stamps", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_participants_status_stamp_coherence",
    ),
  );
  assert.ok(
    migration.includes("status IN ('requested', 'confirmed', 'no_show')"),
  );
  assert.ok(migration.includes("arrived_at IS NULL"));
  assert.ok(migration.includes("boarded_at IS NULL"));
});

test("arrived_meetup carries arrival stamp only", () => {
  assert.ok(migration.includes("status = 'arrived_meetup'"));
  assert.ok(migration.includes("arrived_at IS NOT NULL"));
});

test("boarded carries both stamps", () => {
  assert.ok(migration.includes("status = 'boarded'"));
  assert.ok(migration.includes("boarded_at IS NOT NULL"));
});

test("completed and cancelled stay unconstrained", () => {
  assert.ok(migration.includes("status IN ('completed', 'cancelled')"));
});

test("bundle carries the participant coherence constraint", () => {
  assert.ok(bundle.includes("chk_participants_status_stamp_coherence"));
});

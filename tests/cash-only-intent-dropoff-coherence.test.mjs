// Contract: settlements are cash-only at the table (Taha's
// standing decision; every live writer stamps 'cash'), a
// commute intent's destination_label is one of the 8 fixed
// corridors with max_wait_minutes in the 5..30 picker range,
// and a participant dropoff_label is NULL or a corridor.
// The CHECKs keep a direct-API/RPC caller or an admin/service
// bypass write from storing forms the matching, lobby and
// summary surfaces would trust.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219290000_cash_only_intent_dropoff_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const CORRIDORS = [
  "مدينة نصر",
  "الكوربة ومصر الجديدة",
  "التجمع الخامس",
  "المعادي",
  "الدقي والزمالك",
  "الرحاب",
  "مدينتي",
  "العبور",
];

test("settlements are cash-only", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_settlements_cash_only"));
  assert.ok(migration.includes("CHECK (payment_method = 'cash')"));
});

test("legacy intent labels are backfilled before the corridor CHECK", () => {
  const backfill = migration.indexOf("UPDATE public.commute_intents");
  const check = migration.indexOf(
    "ADD CONSTRAINT chk_intents_destination_corridor",
  );
  assert.ok(backfill >= 0 && check > backfill);
  assert.ok(migration.includes("(من الجامعة)"));
});

test("intent destination stays in the 8 corridors", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_intents_destination_corridor"),
  );
  for (const label of CORRIDORS) {
    assert.ok(migration.includes(`'${label}'`), label);
  }
});

test("intent max_wait stays in the picker range", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_intents_max_wait"));
  assert.ok(migration.includes("CHECK (max_wait_minutes BETWEEN 5 AND 30)"));
});

test("participant dropoff is NULL or a corridor", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_participants_dropoff_corridor"),
  );
  assert.ok(
    migration.includes("CHECK (dropoff_label IS NULL OR dropoff_label IN ("),
  );
});

test("bundle carries the cash-only/intent/dropoff constraints", () => {
  for (const name of [
    "chk_settlements_cash_only",
    "chk_intents_destination_corridor",
    "chk_participants_dropoff_corridor",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});

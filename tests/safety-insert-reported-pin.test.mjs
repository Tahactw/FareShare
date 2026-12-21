// Contract: direct safety_reports inserts cannot name a reported
// user, inflate a data_request to critical, or file an empty report.
// The /safety client never sends reported_user_id, forces
// data_request severity to medium, and requires >=10 trimmed chars;
// guard_safety_report_insert must mirror all three server-side.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218450000_safety_insert_reported_pin.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const safetyPage = read("src/app/safety/page.tsx");

test("guard pins reported_user_id and data_request severity", () => {
  for (const sql of [migration, bundle]) {
    assert.ok(sql.includes("NEW.reported_user_id := NULL;"));
    assert.ok(sql.includes("IF NEW.category = 'data_request' THEN"));
    assert.ok(sql.includes("NEW.severity := 'medium';"));
    assert.ok(
      sql.includes("IF char_length(btrim(NEW.description)) < 10 THEN"),
    );
    assert.ok(sql.includes("RAISE EXCEPTION 'description_too_short'"));
  }
});

test("guard keeps sos rejection, review pin and rate-cap lock", () => {
  for (const sql of [migration, bundle]) {
    assert.ok(sql.includes("RAISE EXCEPTION 'sos_rpc_only'"));
    assert.ok(sql.includes("NEW.reviewed_by := NULL;"));
    assert.ok(
      sql.includes(
        "hashtext('fareshare_safety_report_rate:' || NEW.reporter_id)",
      ),
    );
    assert.ok(sql.includes("RAISE EXCEPTION 'report_rate_limited'"));
  }
});

test("safety client semantics the guard mirrors", () => {
  assert.ok(!safetyPage.includes("reported_user_id"));
  assert.ok(
    safetyPage.includes(
      'severity: category === "data_request" ? "medium" : severity,',
    ),
  );
  // Code points, matching the guard's char_length(btrim(...)) < 10.
  assert.ok(safetyPage.includes("[...cleanDescription].length < 10"));
});

// Identity pin during verification review (pr-watch 2026-12-18 19:55).
//
// guard_profile_update pinned gender/campus only once verified, so
// while a student_id submission was pending a direct profile update
// could flip gender/campus/full_name after uploading the ID -- the
// admin queue never shows gender/campus, and approval verified the
// flipped identity. Migration 20261218410000 pins
// gender/campus/full_name while student_id is pending and full_name
// while driver_license is pending. No database connection; live
// behavior is verified with rollback probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read(
  "migrations/20261218410000_identity_pin_during_verification_review.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

function lastGuard(text) {
  const parts = text.split(
    "CREATE OR REPLACE FUNCTION public.guard_profile_update()",
  );
  assert.ok(parts.length > 1, "guard_profile_update present");
  return parts[parts.length - 1];
}

for (const [label, text] of [
  ["migration", sql],
  ["bundle", bundle],
]) {
  test(`${label}: identity frozen while verification is pending`, () => {
    const guard = lastGuard(text);
    // Verified pin kept.
    assert.ok(
      guard.includes("IF OLD.student_status = 'verified' THEN"),
      "verified pin kept",
    );
    // Pending student_id pins gender/campus/full_name.
    assert.ok(
      guard.includes("vs.submission_type = 'student_id'") &&
        guard.includes("vs.status = 'pending'"),
      "pending student_id check present",
    );
    const studentPin = guard.slice(
      guard.indexOf("vs.submission_type = 'student_id'"),
    );
    for (const pin of [
      "NEW.gender := OLD.gender;",
      "NEW.campus_id := OLD.campus_id;",
      "NEW.full_name := OLD.full_name;",
    ]) {
      assert.ok(studentPin.includes(pin), `student_id pin missing ${pin}`);
    }
    // Pending driver_license pins full_name.
    assert.ok(
      guard.includes("vs.submission_type = 'driver_license'"),
      "pending driver_license check present",
    );
    // Checks are scoped to the profile owner and only run on an
    // actual identity change (ordinary updates pay nothing).
    assert.ok(
      guard.includes("vs.user_id = OLD.user_id"),
      "submission check scoped to owner",
    );
    assert.ok(
      guard.includes("NEW.gender IS DISTINCT FROM OLD.gender") &&
        guard.includes("NEW.full_name IS DISTINCT FROM OLD.full_name"),
      "identity-change gate present",
    );
    // Faculty is deliberately NOT pinned (client-editable today,
    // even when verified).
    assert.ok(
      !guard.includes("NEW.faculty := OLD.faculty;"),
      "faculty must stay editable",
    );
    // Admin early return and email binding survive verbatim.
    assert.ok(
      guard.includes("IF public.current_user_is_admin() THEN"),
      "admin early return kept",
    );
    assert.ok(
      guard.includes("university_email_must_match_account_email"),
      "email binding kept",
    );
  });
}

test("bundle carries the migration", () => {
  assert.ok(
    bundle.includes(
      "20261218410000_identity_pin_during_verification_review.sql",
    ),
    "bundle missing migration header",
  );
});

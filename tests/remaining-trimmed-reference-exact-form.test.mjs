// Contract: the remaining rendered text surfaces store the
// trimmed writer form (verification rejection reason,
// notification title/body, campus/meetup reference text), and
// campus timezone + allowed email domains keep the seed's
// exact reference form.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219590000_remaining_trimmed_reference_exact_form.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("trimmed/reference CHECKs pin the writer forms", () => {
  assert.ok(migration.includes("chk_verif_subs_rejection_reason_trimmed"));
  assert.ok(
    migration.includes("rejection_reason = btrim(rejection_reason)"),
  );
  assert.ok(migration.includes("chk_notifications_text_trimmed"));
  assert.ok(
    migration.includes("title = btrim(title) AND body = btrim(body)"),
  );
  assert.ok(migration.includes("chk_campuses_reference_exact"));
  assert.ok(migration.includes("array_remove(allowed_email_domains, NULL)"));
  assert.ok(migration.includes("array_to_string(allowed_email_domains, ',')"));
  assert.ok(migration.includes("chk_meetup_points_text_trimmed"));
  assert.ok(
    migration.includes("landmark_hint = btrim(landmark_hint)"),
  );
});

test("writers store exactly those shapes", () => {
  // Admin verification rejection trims before sending.
  const admin = read("src/app/admin/verifications/page.tsx");
  assert.ok(admin.includes('rejectionReason = stripInvisibleControlsMultiline(reasonOverride ?? "").trim();'));
  // Seed reference rows carry the exact forms.
  assert.ok(bundle.includes("ARRAY['hu.edu.eg']"));
  assert.ok(bundle.includes("'Africa/Cairo'"));
  assert.ok(
    bundle.includes("20261219590000_remaining_trimmed_reference_exact_form"),
  );
  assert.ok(bundle.includes("chk_campuses_reference_exact"));
});

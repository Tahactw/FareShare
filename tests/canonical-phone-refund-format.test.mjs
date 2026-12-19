// Contract: phone_e164 and refund_instapay carry format CHECKs at
// exactly the client-canonical stored forms (profile editor
// ^\+201[0-9]{9}$; normalizeRefundDestination 01[0125]xxxxxxxx or
// name@instapay), so direct PostgREST writes cannot defeat the
// phone UNIQUE or the #841 refund-destination validation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219050000_canonical_phone_refund_format.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const profile = read("src/app/profile/page.tsx");
const normalize = read("src/lib/normalize-digits.ts");

test("client canonical forms are the ones being mirrored", () => {
  assert.match(profile, /\/\^\\\+201\[0-9\]\{9\}\$\//);
  assert.match(normalize, /\/\^01\[0125\]\\d\{8\}\$\//);
  assert.match(normalize, /@instapay\$\/i/);
});

test("migration adds both format CHECKs", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_profiles_phone_e164_format",
    ),
  );
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_profiles_phone_e164_format"),
  );
  assert.ok(
    migration.includes("phone_e164 ~ '^\\+201[0-9]{9}$'"),
    "phone canonical regex",
  );
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_instapay_format",
    ),
  );
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_driver_subs_refund_instapay_format",
    ),
  );
  assert.ok(
    migration.includes("refund_instapay ~ '^01[0125][0-9]{8}$'"),
    "refund mobile regex",
  );
  assert.ok(
    migration.includes("@instapay$'"),
    "refund handle regex",
  );
  assert.ok(
    migration.includes("char_length(refund_instapay) BETWEEN 12 AND 73"),
    "refund handle length mirrors client 3..64 local part",
  );
});

test("bundle carries both constraints", () => {
  for (const name of [
    "chk_profiles_phone_e164_format",
    "chk_driver_subs_refund_instapay_format",
  ]) {
    assert.ok(bundle.lastIndexOf(name) > -1, `${name} present in bundle`);
  }
});

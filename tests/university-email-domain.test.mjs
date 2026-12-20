// University-email exact-domain contract (issue #948).
//
// The database predicate public.is_university_email() and the client
// isUniversityEmail() must agree exactly: one "@", non-empty local part,
// no whitespace, domain literally hu.edu.eg. Lookalike domains were
// already rejected by the old LIKE pattern (its dots are literal, it
// contains no "_" wildcard); what the exact check additionally closes
// is multiple-"@", empty-local and embedded-whitespace addresses that
// the leading "%" in LIKE '%@hu.edu.eg' used to accept.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { isUniversityEmail } from "../src/lib/backend.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218010000_university_email_exact_domain.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const cases = [
  ["x@hu.edu.eg", true],
  ["X@HU.EDU.EG", true],
  ["  x@hu.edu.eg  ", true],
  ["first.last+tag@hu.edu.eg", true],
  ["x@hu-edu.eg", false],
  ["x@huXedu.eg", false],
  ["x@sub.hu.edu.eg", false],
  ["x@hu.edu.eg.evil.com", false],
  ["x@evil-hu.edu.eg", false],
  ["a@b@hu.edu.eg", false],
  ["@hu.edu.eg", false],
  ["a b@hu.edu.eg", false],
  ["x@hu.edu.eg.", false],
  ["hu.edu.eg", false],
  ["x@gmail.com", false],
  ["", false],
  [null, false],
  [undefined, false],
];

test("client isUniversityEmail is an exact domain match (#948)", () => {
  for (const [email, expected] of cases) {
    assert.equal(
      isUniversityEmail(email),
      expected,
      `isUniversityEmail(${JSON.stringify(email)})`,
    );
  }
});

test("database predicate is the same exact match, in migration and bundle", () => {
  const pattern = String.raw`'^[^@[:space:]]+@hu\.edu\.eg$'`;
  assert.ok(
    migration.includes("CREATE OR REPLACE FUNCTION public.is_university_email"),
    "migration defines is_university_email",
  );
  assert.ok(migration.includes(pattern), "migration uses the exact pattern");
  assert.ok(bundle.includes(pattern), "bundle regenerated with the exact pattern");
  // The three live callers use the predicate, not a LIKE domain pattern.
  for (const fn of [
    "auth_user_is_google_university",
    "guard_profile_university_email",
    "guard_profile_update",
  ]) {
    assert.ok(migration.includes(fn), `migration recreates ${fn}`);
  }
  const codeOnly = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.ok(
    !/I?LIKE\s+'%@hu/i.test(codeOnly),
    "no LIKE domain pattern remains in the new migration code",
  );
  // In the generated bundle the exact-match migration must come after
  // the historical LIKE definitions so fresh installs end exact.
  const exact = bundle.indexOf(
    "20261218010000_university_email_exact_domain.sql",
  );
  for (const historical of [
    "20261211090500_google_auth_university_domain_guard.sql",
    "20261211113000_google_instant_activation.sql",
    "20261211123000_profile_email_update_reject.sql",
  ]) {
    assert.ok(
      exact > bundle.indexOf(historical),
      `bundle order: exact migration after ${historical}`,
    );
  }
});

// AuthClient's submit + forgot-password checks used a bare
// endsWith("@hu.edu.eg"), accepting "@hu.edu.eg", "a b@hu.edu.eg" and
// "a@b@hu.edu.eg" that isUniversityEmail/DB reject (#948 parity gap).
// The forgot path then turned the server rejection into a generic
// check-net/contact-admin notice. Every client check must go through
// the exact predicate; no endsWith domain check may remain in src.
import { readdirSync } from "node:fs";

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

test("no bare endsWith university-domain check remains in src", () => {
  const offenders = [];
  for (const file of sourceFiles(path.join(root, "src"))) {
    const codeOnly = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n");
    if (/\.endsWith\(\s*["']@hu\.edu\.eg["']\s*\)/.test(codeOnly)) {
      offenders.push(path.relative(root, file));
    }
  }
  assert.deepEqual(offenders, []);
  const authClient = read("src/app/auth/AuthClient.tsx");
  assert.match(authClient, /isUniversityEmail\(cleanEmail\)/);
});

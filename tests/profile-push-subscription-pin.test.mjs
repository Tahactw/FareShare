// Profile legacy push_subscription pin (pr-watch 2026-12-18).
//
// user_profiles.push_subscription is legacy (subscriptions live in
// public.push_subscriptions; nothing in src/ touches the column).
// Insert pinned it NULL, but update never pinned it and no size cap
// existed, so a direct profile PATCH could store unbounded JSONB.
// Migration 20261218440000 pins it to OLD on self update and adds
// avatar_key/push_subscription size CHECKs matching precedents.
// No database connection; live behavior is verified with rollback
// probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read(
  "migrations/20261218440000_profile_push_subscription_pin.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("guard_profile_update pins legacy push_subscription to OLD", () => {
  const body = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.guard_profile_update"),
  );
  assert.ok(
    body.includes("NEW.push_subscription := OLD.push_subscription;"),
    "push pin present",
  );
  // Pin sits with the other self-update pins, before the identity
  // pin block from 20261218410000 (kept verbatim).
  assert.ok(
    body.indexOf("NEW.push_subscription") <
      body.indexOf("IF OLD.student_status = 'verified' THEN"),
    "pin with the other column pins",
  );
  for (const needle of [
    "NEW.rating_avg := OLD.rating_avg;",
    "NEW.no_show_count := OLD.no_show_count;",
    "vs.submission_type = 'student_id'",
    "vs.submission_type = 'driver_license'",
    "university_email_must_match_account_email",
  ]) {
    assert.ok(body.includes(needle), `migration missing ${needle}`);
  }
  assert.ok(bundle.includes("NEW.push_subscription := OLD.push_subscription;"));
});

test("avatar_key and push_subscription size caps match precedents", () => {
  for (const needle of [
    "chk_profiles_avatar_key_len",
    "char_length(avatar_key) <= 512",
    "chk_profiles_push_subscription_size",
    "octet_length(push_subscription::text) <= 8192",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
});

test("no client code writes the legacy profile push column", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
  for (const file of walk(path.join(root, "src"))) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    assert.ok(
      !/push_subscription\s*:/.test(text) ||
        file.endsWith(path.join("lib", "push.ts")),
      `${file} writes legacy push_subscription`,
    );
  }
});

// Contract: a stored push subscription can only point at a known
// Web Push service host (the 20261217163000 SSRF allowlist, inlined
// so it does not depend on push_endpoint_allowed surviving) and
// its keys are the base64url forms the browser writer sends
// (p256dh = uncompressed P-256 point, 87 chars; auth = >=16-byte
// secret, 22+ chars). The table CHECKs keep an admin/service write
// (the guard bypass) or a guard replacement from storing an
// arbitrary endpoint send-push would POST to, or empty/garbage
// keys it can never encrypt for.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219280000_push_subscription_form_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("endpoint stays on the Web Push host allowlist", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_push_subscriptions_endpoint_allowed",
    ),
  );
  for (const host of [
    "fcm.googleapis.com",
    "android.googleapis.com",
    "updates.push.services.mozilla.com",
    "web.push.apple.com",
    "%.notify.windows.com",
  ]) {
    assert.ok(migration.includes(`'${host}'`), host);
  }
  assert.ok(migration.includes("'^https://([^/:?#]+)'"));
});

test("p256dh is the 87-char base64url P-256 point form", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_push_subscriptions_p256dh_form"),
  );
  assert.ok(migration.includes("CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$')"));
});

test("auth is a 22-64 char base64url secret form", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_push_subscriptions_auth_form"),
  );
  assert.ok(migration.includes("CHECK (auth ~ '^[A-Za-z0-9_-]{22,64}$')"));
});

test("bundle carries the push subscription form constraints", () => {
  for (const name of [
    "chk_push_subscriptions_endpoint_allowed",
    "chk_push_subscriptions_p256dh_form",
    "chk_push_subscriptions_auth_form",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});

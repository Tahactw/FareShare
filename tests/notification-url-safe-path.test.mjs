// Contract: a notification url can never resolve off-origin. The
// DB CHECK used to pin only '^/[^/]' and the inbox guard only
// startsWith("/") && !startsWith("//"), both admitting
// '/\evil.com' (backslash parses as slash), '/..//evil.com' and
// '/%2e%2e//evil.com' (dot-segment normalization yields a
// protocol-relative pathname), and tab/newline forms the URL
// parser strips into '//'. The client now runs safeInternalPath
// (the auth-redirect guard) and the table CHECK matches it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { safeInternalPath } from "../src/lib/safe-redirect.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const bell = read("src/components/NotificationsBell.tsx");
const migration = read(
  "migrations/20261220130000_notification_url_safe_path.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("inbox guard runs safeInternalPath, not a bare prefix check", () => {
  assert.ok(
    bell.includes('import { safeInternalPath } from "@/lib/safe-redirect";'),
  );
  assert.ok(bell.includes('r.url === "" || safeInternalPath(r.url) !== null'));
  assert.ok(!bell.includes('!r.url.startsWith("//")'));
});

test("dangerous url forms are rejected, writer forms pass", () => {
  for (const bad of [
    "/\\evil.com",
    "/..//evil.com",
    "/%2e%2e//evil.com",
    "/.%2e//evil.com",
    "/\t/evil.com",
    "//evil.com",
    "https://evil.com/",
  ]) {
    assert.equal(safeInternalPath(bad), null, bad);
  }
  for (const good of [
    "/home/",
    "/trips/abc-123/lobby/",
    "/home?browse=1",
    "/admin/verifications/",
    "/",
  ]) {
    assert.equal(safeInternalPath(good), good, good);
  }
});

test("table CHECK rejects backslash, control, dot-segment forms", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_notifications_url_local_path",
    ),
  );
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_notifications_url_local_path"),
  );
  assert.ok(migration.includes("position(chr(92) in url) = 0"));
  assert.ok(migration.includes("url !~ '[[:cntrl:]]'"));
  assert.ok(migration.includes("url !~* '^/((\\.|%2e){1,2}/)+/'"));
});

test("bundle carries the tightened constraint", () => {
  assert.ok(bundle.includes("position(chr(92) in url) = 0"));
  assert.ok(bundle.includes("chk_notifications_url_local_path"));
});

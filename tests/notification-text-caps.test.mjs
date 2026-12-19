// Contract: notifications type/title/body/url carry length CHECKs
// (64/300/1000/512) so no notify_push template or future caller can
// store unbounded inbox/push text; caps sit far above live maxes
// (12/16/98/50) and above templates embedding bounded user text.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219040000_notification_text_caps.sql");
const bundle = read("supabase/01_schema_bundle.sql");

const caps = [
  ["chk_notifications_type_len", "char_length(type) <= 64"],
  ["chk_notifications_title_len", "char_length(title) <= 300"],
  ["chk_notifications_body_len", "char_length(body) <= 1000"],
  ["chk_notifications_url_len", "char_length(url) <= 512"],
];

test("migration adds all four notification text caps", () => {
  for (const [name, check] of caps) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
    assert.ok(migration.includes(`CHECK (${check})`), check);
  }
});

test("bundle carries the constraints", () => {
  for (const [name, check] of caps) {
    const last = bundle.lastIndexOf(name);
    assert.ok(last > -1, `${name} present in bundle`);
    assert.ok(bundle.slice(last, last + 300).includes(check), check);
  }
});

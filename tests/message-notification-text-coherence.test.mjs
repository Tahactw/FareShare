// Contract: chat and inbox text is never blank, and a
// notification url is always a local path. The message guard
// rejects blank bodies but returns NEW untouched for
// postgres/service_role; notify_push writes non-blank Arabic
// title/body with local-path urls, but the table only capped
// lengths. The CHECKs keep an admin/service write or a guard
// replacement from storing a whitespace-only chat bubble, a
// blank inbox row, or an external/protocol-relative url the
// inbox click and push payload would follow off-app.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219250000_message_notification_text_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("trip message body is non-blank after trim", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_trip_messages_body_nonblank",
    ),
  );
  assert.ok(migration.includes("char_length(trim(body)) > 0"));
});

test("notification title and body are non-blank after trim", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_notifications_text_nonblank",
    ),
  );
  assert.ok(migration.includes("char_length(trim(title)) > 0"));
});

test("notification url is a local path, never protocol-relative", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_notifications_url_local_path",
    ),
  );
  assert.ok(migration.includes("url ~ '^/[^/]'"));
  assert.ok(migration.includes("url = '/'"));
});

test("bundle carries all three text-coherence constraints", () => {
  assert.ok(bundle.includes("chk_trip_messages_body_nonblank"));
  assert.ok(bundle.includes("chk_notifications_text_nonblank"));
  assert.ok(bundle.includes("chk_notifications_url_local_path"));
});

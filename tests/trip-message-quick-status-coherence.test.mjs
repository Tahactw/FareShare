// Contract: a quick_status trip message is a canned status
// pill -- its body is exactly one of the three strings the
// lobby client sends, pinned at the table (not only in the
// client/guard) -- and text/quick_status bodies are stored
// trimmed exactly as sendMessage writes them. System bodies
// (server templates embedding names) stay outside the trim
// rule. The one legacy 'أنا عند البوابة' row is backfilled to
// the current writer wording.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219400000_trip_message_quick_status_coherence.sql",
);
const mistannikowa = read(
  "migrations/20261221040000_quick_status_mistannikowa.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");

test("quick_status body is pinned to the three client strings", () => {
  for (const body of ["أنا عند نقطة التجمع", "في الطريق", "٥ دقايق وأوصل"]) {
    assert.ok(lobby.includes(`'${body}'`), `client sends ${body}`);
    assert.ok(migration.includes(`'${body}'`), `migration pins ${body}`);
  }
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_trip_messages_quick_status_body",
    ),
  );
  assert.ok(migration.includes("message_type <> 'quick_status'"));
  assert.ok(bundle.includes("chk_trip_messages_quick_status_body"));
});

test("fourth quick reply مستنيكوا is whitelisted (#1557)", () => {
  // #1538 added 'مستنيكوا' to the client but the CHECK still
  // pinned the old three, so sending it always failed.
  assert.ok(lobby.includes("'مستنيكوا'"));
  assert.ok(mistannikowa.includes("'مستنيكوا'"));
  assert.ok(
    mistannikowa.includes(
      "ADD CONSTRAINT chk_trip_messages_quick_status_body",
    ),
  );
  for (const body of ["أنا عند نقطة التجمع", "في الطريق", "٥ دقايق وأوصل"]) {
    assert.ok(mistannikowa.includes(`'${body}'`), `keeps ${body}`);
  }
  assert.ok(bundle.includes("'مستنيكوا'"));
});

test("legacy canned wording is backfilled before the CHECK", () => {
  const backfill = migration.indexOf("SET body = 'أنا عند نقطة التجمع'");
  const check = migration.indexOf(
    "ADD CONSTRAINT chk_trip_messages_quick_status_body",
  );
  assert.ok(backfill > -1 && check > backfill);
  assert.ok(migration.includes("AND body = 'أنا عند البوابة'"));
});

test("text/quick_status bodies are stored trimmed, system exempt", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_trip_messages_body_trimmed"),
  );
  assert.ok(migration.includes("message_type = 'system'"));
  assert.ok(migration.includes("OR body = btrim(body)"));
  assert.ok(bundle.includes("chk_trip_messages_body_trimmed"));
});

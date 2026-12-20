// Notification-sink invisible-control class (pr-watch 2026-12-21
// 01:25): #1493/#1495 stripped member free text at write sites, but
// notifications.title/body are composed server-side by notify_push
// embedding that text and rendered raw in the bell + push payload.
// Fix: strip inside notify_push, CHECK at rest, bell display-strip.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("migration strips in notify_push and CHECKs notifications", () => {
  const sql = read(
    "migrations/20261221030000_invisible_controls_notifications.sql",
  );
  assert.match(sql, /p_title := regexp_replace\(COALESCE\(p_title, ''\)/);
  assert.match(sql, /p_body := regexp_replace\(COALESCE\(p_body, ''\)/);
  // ZWNJ/ZWJ exempt: pattern must not span U+200B-U+200F.
  assert.ok(!sql.includes("\\u200B-\\u200F"), "ZWNJ/ZWJ stay legal");
  assert.ok(sql.includes("[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F"), "tab/LF/CR exempt");
  assert.match(sql, /ALTER TABLE public\.notifications/);
  assert.ok(sql.includes("title !~") && sql.includes("body !~"));
  // Coalesce/retention behavior of the redefined function preserved.
  assert.match(sql, /v_push_ids/);
  assert.match(sql, /90 days/);
  assert.match(
    read("supabase/01_schema_bundle.sql"),
    /20261221030000_invisible_controls_notifications/,
  );
});

test("bell display-strips title/body at the load boundary", () => {
  const bell = read("src/components/NotificationsBell.tsx");
  assert.match(
    bell,
    /title: stripInvisibleControlsMultiline\(row\.title\)/,
  );
  assert.match(bell, /body: stripInvisibleControlsMultiline\(row\.body\)/);
});

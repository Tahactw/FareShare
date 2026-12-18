// Rate-cap insert guard concurrency locks (pr-watch 2026-12-18
// 17:55).
//
// guard_safety_report_insert (5 reports/24h),
// guard_trip_message_insert (20 messages/60s) and
// guard_user_block_insert (200 total / 30 per hour) all
// SELECT-count-then-INSERT with no lock: parallel direct-API
// transactions each counted only committed rows, so a burst
// bypassed every cap (admin safety-queue flood, lobby chat +
// group-push flood, block-list inflation). Migration
// 20261218350000 serializes each guard per
// reporter/sender/blocker with a namespaced advisory xact lock
// after the privileged bypass. No database connection; live
// behavior is verified with rollback probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read(
  "migrations/20261218350000_rate_cap_guard_concurrency_locks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const guards = [
  {
    fn: "CREATE OR REPLACE FUNCTION public.guard_safety_report_insert()",
    lock: "hashtext('fareshare_safety_report_rate:' || NEW.reporter_id)",
    cap: "recent_safety_report_count(NEW.reporter_id) >= 5",
    invariants: ["sos_rpc_only", "report_rate_limited", "description_too_long"],
  },
  {
    fn: "CREATE OR REPLACE FUNCTION public.guard_trip_message_insert()",
    lock: "hashtext('fareshare_trip_message_rate:' || NEW.sender_id)",
    cap: "recent_trip_message_count(NEW.sender_id) >= 20",
    invariants: ["invalid_message", "trip_chat_closed", "message_rate_limited"],
  },
  {
    fn: "CREATE OR REPLACE FUNCTION public.guard_user_block_insert()",
    lock: "hashtext('fareshare_user_block_rate:' || NEW.blocker_id)",
    cap: "blocker_id = NEW.blocker_id) >= 200",
    invariants: ["block_limit_reached", "block_rate_limited"],
  },
];

test("each rate-cap guard locks per user before counting", () => {
  for (const g of guards) {
    const start = sql.indexOf(g.fn);
    assert.ok(start >= 0, `missing ${g.fn}`);
    const body = sql.slice(start, sql.indexOf("$$;", start));
    const bypassAt = body.indexOf("'postgres', 'service_role'");
    const lockAt = body.indexOf(g.lock);
    const capAt = body.indexOf(g.cap);
    assert.ok(bypassAt >= 0, `${g.fn}: privileged bypass kept`);
    assert.ok(lockAt > bypassAt, `${g.fn}: lock after bypass`);
    assert.ok(capAt > lockAt, `${g.fn}: lock before cap count`);
    assert.ok(bundle.includes(g.lock), `bundle missing lock for ${g.fn}`);
    for (const needle of g.invariants) {
      assert.ok(body.includes(needle), `${g.fn}: missing ${needle}`);
      assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
    }
  }
});

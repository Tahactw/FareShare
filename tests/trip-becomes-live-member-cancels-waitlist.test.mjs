// Contract (remy-work 2026-12-20): a trip that BECOMES live cancels
// EVERY member's waitlist rows, not only the creator's.
// 20261220090000 covered the creator; a participant of expired-window
// trip A could legally wait on full live trip B (join_waitlist
// refuses only riders on a live trip), and flipping A live left them
// active on A plus head/offered on B -- accept fails one-active, the
// offered hold stays locked, the stale row blocks other waitlist
// joins. Migration 20261220120000 extends the AFTER crossing trigger
// to creator + active participants, sorted, cancelling/restoring all
// rows before offer_next runs once per affected trip.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migrationPath =
  "migrations/20261220120000_trip_becomes_live_member_cancels_waitlist.sql";
const migration = existsSync(path.join(root, migrationPath))
  ? read(migrationPath)
  : "";
const bundle = read("supabase/01_schema_bundle.sql");

test("crossing cancels creator and active members' waits, sorted", () => {
  assert.ok(
    migration.includes(
      "CREATE OR REPLACE FUNCTION public.cancel_creator_waitlist_on_trip_live()",
    ),
  );
  // Creator plus this trip's active participants, one member set.
  assert.ok(migration.includes("SELECT NEW.creator_id"));
  assert.ok(migration.includes("UNION"));
  assert.ok(migration.includes("tp.trip_id = NEW.id"));
  assert.ok(
    migration.includes(
      "tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')",
    ),
  );
  assert.ok(migration.includes("w.status IN ('waiting', 'offered')"));
  assert.ok(migration.includes("ORDER BY w.user_id, w.id"));
  assert.ok(migration.includes("FOR UPDATE"));
  assert.ok(migration.includes("SET status = 'cancelled'"));
});

test("offered holds restored, offer_next once per trip after all cancels", () => {
  const cancelAt = migration.indexOf("SET status = 'cancelled'");
  const restoreAt = migration.indexOf(
    "seats_available + v_wait.seats_needed",
  );
  const offerAt = migration.indexOf(
    "PERFORM public.offer_next_waitlisted(v_trip_id)",
  );
  assert.ok(cancelAt !== -1 && restoreAt !== -1 && offerAt !== -1);
  // No intermediate offer can land on a member about to be cancelled.
  assert.ok(cancelAt < offerAt && restoreAt < offerAt);
  assert.ok(migration.includes("v_wait.status = 'offered'"));
  assert.ok(
    migration.includes("SELECT DISTINCT t FROM unnest(v_affected) AS t ORDER BY t"),
  );
});

test("only the not-live -> live crossing runs the loop", () => {
  assert.ok(migration.includes("NEW.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("NEW.departure_window_end > now()"));
  assert.ok(migration.includes("OLD.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("OLD.departure_window_end > now()"));
  assert.ok(
    migration.includes(
      "REVOKE ALL ON FUNCTION public.cancel_creator_waitlist_on_trip_live()",
    ),
  );
});

test("bundle carries the member waitlist-cancel crossing guard", () => {
  assert.ok(
    bundle.includes(
      "20261220120000_trip_becomes_live_member_cancels_waitlist.sql",
    ),
  );
  assert.ok(bundle.includes("ORDER BY w.user_id, w.id"));
});

// Contract (#957): a trip that BECOMES live after creation ends the
// creator's wait, exactly like live creation (20261220080000) and
// reserve_trip_seat (20261218240000). Before this, a rider waitlisted
// (or holding the 90s offer) on full trip B could insert trip A with
// an already-expired window -- non-live, so creation left the wait
// untouched and join_waitlist also allows waiting while A is expired
// -- then PATCH A matching -> locked -> boarding (guard_trip_write
// allows those forward steps and pins the window), ending up creator
// of a live trip while still head of B's queue: freed seat stealable
// ahead of the queue, offered hold locked although accept would fail
// the one-active check, stale row blocking other waitlist joins.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migrationPath =
  "migrations/20261220090000_trip_becomes_live_cancels_waitlist.sql";
const migration = existsSync(path.join(root, migrationPath))
  ? read(migrationPath)
  : "";
const bundle = read("supabase/01_schema_bundle.sql");

test("becoming live cancels creator waiting/offered rows", () => {
  assert.ok(
    migration.includes(
      "CREATE OR REPLACE FUNCTION public.cancel_creator_waitlist_on_trip_live()",
    ),
  );
  assert.ok(
    migration.includes(
      "AFTER UPDATE OF status, departure_window_end ON public.trips",
    ),
  );
  assert.ok(migration.includes("WHERE user_id = NEW.creator_id"));
  assert.ok(migration.includes("status IN ('waiting', 'offered')"));
  assert.ok(
    migration.includes("SET status = 'cancelled', offer_expires_at = NULL"),
  );
});

test("only the not-live -> live transition cancels", () => {
  // NEW live, same definition as guard_one_active_trip.
  assert.ok(migration.includes("NEW.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("NEW.status IN ('matching', 'locked')"));
  assert.ok(migration.includes("NEW.departure_window_end > now()"));
  // OLD not live: a trip that was already live (normal locked ->
  // boarding after the join window) must not re-run the loop.
  assert.ok(migration.includes("OLD.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("OLD.status IN ('matching', 'locked')"));
  assert.ok(migration.includes("OLD.departure_window_end > now()"));
});

test("creator advisory lock is taken before the flip is visible", () => {
  // BEFORE UPDATE lock-only trigger serializes the transition against
  // join/leave/accept/reserve for the same user, like
  // guard_one_active_trip does at creation; the cancel itself stays
  // AFTER so an offer push never precedes a rejectable update.
  assert.ok(
    migration.includes(
      "CREATE OR REPLACE FUNCTION public.lock_creator_on_trip_becomes_live()",
    ),
  );
  assert.ok(
    migration.includes(
      "BEFORE UPDATE OF status, departure_window_end ON public.trips",
    ),
  );
  assert.ok(
    migration.includes("pg_advisory_xact_lock(hashtext(NEW.creator_id))"),
  );
});

test("offered hold is restored and passed to the next waiter", () => {
  assert.ok(migration.includes("IF v_wait.status = 'offered' THEN"));
  assert.ok(migration.includes("seats_available + v_wait.seats_needed"));
  assert.ok(
    migration.includes("PERFORM public.offer_next_waitlisted(v_wait.trip_id)"),
  );
});

test("bundle carries the becomes-live waitlist triggers", () => {
  assert.ok(bundle.includes("trips_cancel_waitlist_on_live"));
  assert.ok(bundle.includes("cancel_creator_waitlist_on_trip_live"));
  assert.ok(bundle.includes("lock_creator_on_trip_becomes_live"));
});

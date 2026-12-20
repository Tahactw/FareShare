// Contract: creating a live trip ends the creator's wait, exactly
// like reserve_trip_seat (20261218240000). Before
// 20261220080000 a rider waitlisted (or holding the 90s offer) on
// full trip B could create trip A and stay head of B's queue
// while ineligible -- freed seat stealable ahead of the queue,
// offered hold locked although accept would fail one-active, and
// the stale row blocking any other waitlist join.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261220080000_trip_create_cancels_waitlist.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("live trip creation cancels creator waiting/offered rows", () => {
  assert.ok(
    migration.includes(
      "CREATE OR REPLACE FUNCTION public.cancel_creator_waitlist_on_trip_create()",
    ),
  );
  assert.ok(migration.includes("AFTER INSERT ON public.trips"));
  assert.ok(migration.includes("WHERE user_id = NEW.creator_id"));
  assert.ok(migration.includes("status IN ('waiting', 'offered')"));
  assert.ok(
    migration.includes(
      "SET status = 'cancelled', offer_expires_at = NULL",
    ),
  );
});

test("only a live new trip cancels, same live definition as the guard", () => {
  assert.ok(migration.includes("NEW.status IN ('boarding', 'in_progress')"));
  assert.ok(migration.includes("NEW.status IN ('matching', 'locked')"));
  assert.ok(migration.includes("NEW.departure_window_end > now()"));
});

test("offered hold is restored and passed to the next waiter", () => {
  assert.ok(migration.includes("IF v_wait.status = 'offered' THEN"));
  assert.ok(
    migration.includes(
      "seats_available + v_wait.seats_needed",
    ),
  );
  assert.ok(
    migration.includes("PERFORM public.offer_next_waitlisted(v_wait.trip_id)"),
  );
});

test("bundle carries the trip-create waitlist trigger", () => {
  assert.ok(bundle.includes("trips_cancel_waitlist_on_create"));
  assert.ok(bundle.includes("cancel_creator_waitlist_on_trip_create"));
});

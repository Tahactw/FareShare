// Contract: a direct reserve must cancel the caller's active
// waitlist row. Without it, a rider waitlisted on full trip B who
// reserves trip A stays head of B's queue while ineligible:
// offer_next_waitlisted skips them, B's freed seat sits publicly
// reservable (stealable ahead of the queue) and stranded (nothing
// re-offers a 'waiting' row later), and the stale row blocks
// joining any other waitlist. An 'offered' row must release its
// hold and pass the seat to the next waiter. The accept path must
// mark its row accepted BEFORE calling reserve, or reserve's
// cancel loop would double-release the accept hold.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL(
    "../migrations/20261218240000_reserve_cancels_waitlist.sql",
    import.meta.url,
  ),
  "utf8",
);
const bundle = readFileSync(
  new URL("../supabase/01_schema_bundle.sql", import.meta.url),
  "utf8",
);

test("reserve cancels active waitlist rows after the booking writes", () => {
  const cancel = migration.indexOf("FROM public.trip_waitlist");
  assert.ok(cancel > 0, "waitlist cancel loop missing");
  assert.match(
    migration,
    /WHERE user_id = v_user_id AND status IN \('waiting', 'offered'\)/,
  );
  assert.match(migration, /SET status = 'cancelled'/);
  // Runs after the intent spend (last booking write) and before
  // RETURN, so no later raise can roll back an offer whose push
  // already went out.
  assert.ok(cancel > migration.indexOf("SET status = 'matched'"));
  assert.ok(cancel < migration.indexOf("RETURN v_participant"));
});

test("offered hold is restored and passed to the next waiter", () => {
  assert.match(migration, /IF v_wait\.status = 'offered' THEN/);
  assert.match(
    migration,
    /seats_available = LEAST\(total_seats,\s+seats_available \+ v_wait\.seats_needed\)/,
  );
  assert.match(
    migration,
    /PERFORM public\.offer_next_waitlisted\(v_wait\.trip_id\)/,
  );
});

test("accept marks its row accepted before calling reserve", () => {
  const accept = migration.slice(
    migration.indexOf(
      "CREATE OR REPLACE FUNCTION public.accept_waitlist_offer(",
    ),
  );
  const mark = accept.indexOf("SET status = 'accepted'");
  const call = accept.indexOf("public.reserve_trip_seat(");
  assert.ok(mark > 0 && call > 0);
  assert.ok(mark < call, "accepted mark must precede reserve call");
});

test("bundle carries the fix as the last reserve + accept definitions", () => {
  const lastReserve = bundle.lastIndexOf(
    "CREATE OR REPLACE FUNCTION public.reserve_trip_seat(",
  );
  assert.ok(lastReserve > 0);
  const reserveTail = bundle.slice(lastReserve);
  assert.match(
    reserveTail,
    /WHERE user_id = v_user_id AND status IN \('waiting', 'offered'\)/,
  );
  const lastAccept = bundle.lastIndexOf(
    "CREATE OR REPLACE FUNCTION public.accept_waitlist_offer(",
  );
  assert.ok(lastAccept > lastReserve);
  const acceptTail = bundle.slice(lastAccept);
  assert.ok(
    acceptTail.indexOf("SET status = 'accepted'") <
      acceptTail.indexOf("public.reserve_trip_seat("),
  );
});

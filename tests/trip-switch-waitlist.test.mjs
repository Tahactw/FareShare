// Contract: atomic trip-switch must offer the freed seat to the old
// trip's waitlist (#957) and must refuse switching out of a trip
// that is no longer matching/locked (leave_trip's gate). Without
// the offer, the freed seat sat in seats_available for any direct
// reserve to steal ahead of the queue; without the status gate, a
// confirmed-but-unboarded rider could switch out of a boarding/
// in_progress trip, escaping the no-show close-out.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL(
    "../migrations/20261218210000_trip_switch_waitlist_status.sql",
    import.meta.url,
  ),
  "utf8",
);
const bundle = readFileSync(
  new URL("../supabase/01_schema_bundle.sql", import.meta.url),
  "utf8",
);

test("switch requires old trip matching/locked and not boarded", () => {
  assert.match(
    migration,
    /v_replace_trip\.status NOT IN \('matching', 'locked'\)/,
  );
  assert.match(migration, /v_replace_participant\.boarded_at IS NOT NULL/);
});

test("freed old-trip seat is offered to the waitlist before return", () => {
  const offer = migration.indexOf(
    "PERFORM public.offer_next_waitlisted(p_replace_trip_id)",
  );
  assert.ok(offer > 0, "offer_next_waitlisted(p_replace_trip_id) missing");
  // Offer runs after the new booking is written (intent spend is the
  // last write before it) and before RETURN, so no later raise can
  // roll back an offer whose push already went out.
  assert.ok(offer > migration.indexOf("SET status = 'matched'"));
  assert.ok(offer < migration.indexOf("RETURN v_participant"));
});

test("bundle carries the switch fix as the last reserve definition", () => {
  const lastReserve = bundle.lastIndexOf(
    "CREATE OR REPLACE FUNCTION public.reserve_trip_seat(",
  );
  assert.ok(lastReserve > 0);
  const tail = bundle.slice(lastReserve);
  assert.match(tail, /v_replace_trip\.status NOT IN \('matching', 'locked'\)/);
  assert.match(
    tail,
    /PERFORM public\.offer_next_waitlisted\(p_replace_trip_id\)/,
  );
});

// Server-side contract coverage (issue #802).
//
// These tests pin the database guards that enforce the critical
// invariants in Supabase (RLS/triggers/RPCs) by asserting the guard
// definitions still exist in migrations/ and in the generated
// fresh-project bundle. They deliberately do NOT connect to any
// database: fixtures cannot mutate production because there is no
// connection at all. Live behavior of these guards was verified
// separately with rollback-only probes when each guard shipped;
// this suite fails loudly if a future edit drops or renames one.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const bundle = read("supabase/01_schema_bundle.sql");

function migration(name) {
  return read(path.join("migrations", name));
}

function assertGuard(file, needles, invariant) {
  const sql = migration(file);
  for (const needle of needles) {
    assert.ok(
      sql.includes(needle),
      `${invariant}: ${file} no longer contains ${JSON.stringify(needle)}`,
    );
    assert.ok(
      bundle.includes(needle),
      `${invariant}: bundle is missing ${JSON.stringify(needle)} — regenerate with node supabase/bundle.mjs --write`,
    );
  }
}

test("verified-driver publishing is enforced in the database", () => {
  assertGuard(
    "20261217110000_subscription_publishable_gate.sql",
    [
      "driver_not_verified",
      "student_not_verified",
      "verified_vehicle_required",
      "subscription_cancel_pending",
    ],
    "verified-driver publishing",
  );
});

test("no commission: settlement fee is forced to zero server-side", () => {
  assertGuard(
    "20261215140000_no_commission_monthly_subscription.sql",
    ["NEW.platform_fee_egp := 0"],
    "subscription-only money model",
  );
});

test("settlement duplicate prevention is enforced in the database", () => {
  assertGuard(
    "20261217043000_settlement_duplicate_after_transfer.sql",
    ["duplicate_settlement", "invalid_settlement"],
    "settlement duplicate prevention",
  );
});

test("unboarded rider cannot settle after trip completion (#798)", () => {
  assertGuard(
    "20261217220000_unboarded_rider_settlement.sql",
    ["unboarded_rider"],
    "settlement eligibility",
  );
});

test("safety reports are admin-only in the database", () => {
  assertGuard(
    "20261217140000_safety_triage_and_verify_lock.sql",
    [
      "safety_reports_update_admin",
      "safety_report_admin_only",
      "safety_report_immutable",
      "safety_report_bad_transition",
    ],
    "admin-only safety access",
  );
});

test("commute replacement publishes before retiring the old intent (#799)", () => {
  const page = read("src/app/commute/new/page.tsx");
  const start = page.indexOf("async function retireAndResubmit()");
  assert.ok(start >= 0, "retireAndResubmit not found");
  const body = page.slice(start, start + 4000);
  const publishFirst = body.indexOf("await handleSubmit");
  const cancel = body.indexOf('.update({ status: "cancelled" })');
  assert.ok(publishFirst >= 0, "replacement no longer goes through handleSubmit");
  assert.ok(
    cancel === -1 || publishFirst < cancel,
    "old intent must not be cancelled before the replacement publishes",
  );
});

test("leaving a trip restores the searching intent (#852)", () => {
  assertGuard(
    "20261217224500_leave_trip_restore_intent.sql",
    [
      "restore_intent_after_leave",
      "WHEN expires_at > now() THEN 'searching'",
      "EXCEPTION WHEN unique_violation",
      "v_cancelled.user_id, v_cancelled.intent_id",
      "restore_intent_after_leave(v_uid, v_leaver_intent_id)",
    ],
    "intent restore on leave",
  );
  // All three leave paths must call the helper: driver-cancel loop,
  // creator transfer/empty, and member leave.
  const sql = migration("20261217224500_leave_trip_restore_intent.sql");
  const calls = sql.split("PERFORM public.restore_intent_after_leave").length - 1;
  assert.equal(calls, 3, "leave_trip must restore intents on all three paths");
});

test("live driver location is unreadable once the trip ends (#950)", () => {
  assertGuard(
    "20261218030000_live_position_read_guard.sql",
    [
      // SELECT mirrors the write guard: members read only on a live
      // trip; the sharing driver keeps reading their own row.
      "trip_live_positions_select_members",
      "t.status IN ('boarding', 'in_progress')",
      "t.status IN ('matching', 'locked')",
      "t.departure_window_end > now()",
      "trip_live_positions.updated_at > now() - interval '15 minutes'",
      "t.creator_id = public.current_auth_user_id()",
      // Server-side deletion in the same transaction as the trip
      // ending (or the creator changing away from the sharer) —
      // never left to the driver's client.
      "delete_live_position_on_trip_end",
      "NEW.status IN ('cancelled', 'completed')",
      "DELETE FROM public.trip_live_positions",
      "trips_delete_live_position_on_end",
      "AFTER UPDATE OF status, creator_id ON public.trips",
    ],
    "live-location end-of-trip privacy",
  );
});

test("abandoned boarding trips have a governed exit and stale sweep (#953)", () => {
  assertGuard(
    "20261218010000_boarding_cancel_and_stale_sweep.sql",
    [
      "cancel_boarding_trip",
      "passenger_boarded",
      "already_cancelled",
      "trip_not_boarding",
      "expire_stale_trips",
      "INTERVAL '45 minutes'",
      "INTERVAL '2 hours'",
      "restore_intent_after_leave",
      "stale_trip_expired",
    ],
    "boarding cancel + stale sweep",
  );
  const sql = migration("20261218010000_boarding_cancel_and_stale_sweep.sql");
  // The internal canceller must never be directly callable by clients.
  assert.ok(
    sql.includes(
      "REVOKE ALL ON FUNCTION public.cancel_trip_internal(UUID, TEXT, TEXT)",
    ),
    "cancel_trip_internal must stay server-only",
  );
});

test("one active trip per user is enforced in reserve_trip_seat (#954)", () => {
  assertGuard(
    "20261218020000_one_active_trip_reserve.sql",
    [
      "already_active_trip:%",
      "p_replace_trip_id",
      "switched_trip",
      "DROP FUNCTION IF EXISTS public.reserve_trip_seat(UUID, INT, UUID, TEXT)",
    ],
    "one active trip",
  );
});

test("expired intent lifecycle is server-enforced (#955)", () => {
  assertGuard(
    "20261218030000_expired_intent_lifecycle.sql",
    [
      "expire_my_searching_intent",
      "intent_expired",
      "LEAST(COALESCE(v_intent.expires_at",
    ],
    "expired intent lifecycle",
  );
  const sql = migration("20261218030000_expired_intent_lifecycle.sql");
  const raises = sql.split("RAISE EXCEPTION 'intent_expired'").length - 1;
  assert.equal(raises, 2, "find_matching_trips and reserve must both reject expired intents");
});

test("participant removal and no-show closure are server-enforced (#956)", () => {
  assertGuard(
    "20261218040000_participant_removal_noshow.sql",
    [
      "remove_trip_participant",
      "removed_by_creator",
      "removed_from_trip",
      "participant_not_removable",
      "close_participants_on_trip_completed",
      "no_show_count = no_show_count + 1",
      "arrived_not_boarded",
    ],
    "removal + no-show closure",
  );
});

test("smart waitlist is server-enforced with a 90s hold (#957)", () => {
  assertGuard(
    "20261218050000_smart_waitlist.sql",
    [
      "trip_waitlist",
      "join_waitlist",
      "accept_waitlist_offer",
      "offer_next_waitlisted",
      "expire_waitlist_offers",
      "INTERVAL '90 seconds'",
      "idx_waitlist_one_active_per_user",
    ],
    "smart waitlist",
  );
  const sql = migration("20261218050000_smart_waitlist.sql");
  const hooks = sql.split("PERFORM public.offer_next_waitlisted(p_trip_id)").length - 1;
  assert.ok(hooks >= 3, "leave, removal and leave_waitlist must offer the next waiter");
});

test("every migration is present in the generated bundle", () => {
  const files = readdirSync(path.join(root, "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    // The admin bootstrap is intentionally skipped by bundle.mjs.
    if (file === "20261209171000_admin_bootstrap.sql") continue;
    assert.ok(
      bundle.includes(`-- ===== migrations/${file} =====`),
      `bundle missing migrations/${file} — run node supabase/bundle.mjs --write`,
    );
  }
});

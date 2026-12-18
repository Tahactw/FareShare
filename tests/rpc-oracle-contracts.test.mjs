// RPC-oracle / photo-enumeration contracts (issue #949).
//
// Pins the least-privilege gates added by
// migrations/20261218020000_rpc_oracle_hardening.sql so a future edit
// cannot silently re-open the oracles:
//   1. check_trip_participant only answers about the caller themself.
//   2. has_active_driver_subscription only answers about the caller
//      (or an admin); internal cross-user checks use the private
//      schema, which PostgREST does not expose.
//   3. trips_with_blocked_participant only serves verified,
//      unrestricted students, caps the array at 20, and only for
//      matching trips actually visible to the caller.
//   4. Avatar reads are limited to the owner, an admin, or a verified
//      student entitled to see that member (shared trip, or a
//      pre-join visible matching trip) — no bucket listing/enumeration
//      of every student's photo.
//   5. Same class: recent_*_count rate-limit helpers only count the
//      caller's own rows.
// Like server-contracts.test.mjs this connects to no database; live
// before/after probes are documented in the migration header for the
// leader applying it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261218020000_rpc_oracle_hardening.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const storage = read("supabase/02_storage.sql");

function assertInMigrationAndBundle(needles, invariant) {
  for (const needle of needles) {
    assert.ok(
      migration.includes(needle),
      `${invariant}: migration no longer contains ${JSON.stringify(needle)}`,
    );
    assert.ok(
      bundle.includes(needle),
      `${invariant}: bundle is missing ${JSON.stringify(needle)} — regenerate with node supabase/bundle.mjs --write`,
    );
  }
}

test("check_trip_participant is caller-only (#949)", () => {
  assertInMigrationAndBundle(
    [
      "CREATE OR REPLACE FUNCTION public.check_trip_participant(",
      "p_user_id = public.current_auth_user_id()",
    ],
    "check_trip_participant caller gate",
  );
});

test("has_active_driver_subscription is caller/admin-only, internal twin is private (#949)", () => {
  assertInMigrationAndBundle(
    [
      "CREATE SCHEMA IF NOT EXISTS private",
      "CREATE OR REPLACE FUNCTION private.has_active_driver_subscription(p_user_id TEXT)",
      "CREATE OR REPLACE FUNCTION public.has_active_driver_subscription(p_user_id TEXT)",
      "private.has_active_driver_subscription(p_user_id)",
      // Room-convert checks the driver's subscription while the caller
      // is a different member, so it must use the private twin.
      "private.has_active_driver_subscription(v_driver_id)",
    ],
    "has_active_driver_subscription gate",
  );
});

test("trips_with_blocked_participant is verified-only, capped, visible-only (#949)", () => {
  assertInMigrationAndBundle(
    [
      "CREATE OR REPLACE FUNCTION public.trips_with_blocked_participant(p_trip_ids UUID[])",
      "p_trip_ids[1:20]",
      "up.student_status = 'verified'",
      "t.status = 'matching'",
      "t.seats_available > 0",
      "t.departure_window_end > now()",
    ],
    "trips_with_blocked_participant gate",
  );
});

test("avatar reads cannot enumerate the bucket (#949)", () => {
  assertInMigrationAndBundle(
    [
      "CREATE OR REPLACE FUNCTION private.can_read_avatar(p_object_name TEXT)",
      "private.can_read_avatar(name)",
    ],
    "avatar read gate",
  );
  assert.ok(
    storage.includes("private.can_read_avatar(name)"),
    "02_storage.sql select policy must use private.can_read_avatar(name)",
  );
  // The old broad clause let any verified student read/list any avatar.
  assert.ok(
    !storage.includes("(storage.foldername(name))[1] = 'avatars'\n      AND EXISTS"),
    "02_storage.sql still contains the broad any-verified-student avatar clause",
  );
});

test("recent_*_count helpers are caller-only (same class, #949)", () => {
  assertInMigrationAndBundle(
    [
      "CREATE OR REPLACE FUNCTION public.recent_trip_message_count(p_sender_id TEXT)",
      "CREATE OR REPLACE FUNCTION public.recent_room_message_count(p_sender_id TEXT)",
      "CREATE OR REPLACE FUNCTION public.recent_safety_report_count(p_reporter_id TEXT)",
    ],
    "recent count caller gate",
  );
});

// In-trip SOS + temporary trip-share link contracts (issue #951).
//
// Pins the database + client pieces: hashed, expiring, revocable share
// links that die when the trip ends; a public read that returns only
// the minimum (no phone/documents/plate/passengers); member-only SOS
// that files a critical report and notifies admins; and the legacy
// permanent share-token RPC restricted away from finished trips and
// anon callers. No database connection (see
// server-contracts.test.mjs for the pattern); live behavior is
// verified with rollback probes when the migration ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read("migrations/20261218170000_sos_and_trip_share_links.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("share links are hashed, expiring, revocable, and member-created", () => {
  for (const needle of [
    "CREATE TABLE IF NOT EXISTS public.trip_share_links",
    "token_hash TEXT NOT NULL UNIQUE",
    "REVOKE ALL ON TABLE public.trip_share_links FROM PUBLIC, anon, authenticated",
    "extensions.gen_random_bytes(24)",
    "encode(extensions.digest(v_token, 'sha256'), 'hex')",
    "interval '12 hours'",
    "not_trip_member",
    "trip_share_caller_is_member",
    // Rotation revokes the caller's previous live link.
    "SET revoked_at = now()",
    "GRANT EXECUTE ON FUNCTION public.create_trip_share_link(UUID)",
    "GRANT EXECUTE ON FUNCTION public.revoke_trip_share_link(UUID)",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
  // The raw token is never stored.
  assert.ok(!sql.includes("token TEXT NOT NULL"));
});

test("public shared-trip read is minimum-data and dies with the trip", () => {
  for (const needle of [
    "CREATE OR REPLACE FUNCTION public.get_shared_trip(p_token TEXT)",
    "link.revoked_at IS NULL",
    "link.expires_at > now()",
    "t.status IN ('matching', 'locked', 'boarding', 'in_progress')",
    "split_part(up.full_name, ' ', 1)",
    "pos.updated_at > now() - interval '15 minutes'",
    "trips_revoke_share_links_on_end",
    "GRANT EXECUTE ON FUNCTION public.get_shared_trip(TEXT)",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
  // No private data in the public projection.
  const fn = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.get_shared_trip"),
    sql.indexOf("REVOKE ALL ON FUNCTION public.get_shared_trip"),
  );
  for (const banned of [
    "phone",
    "plate",
    "destination_point",
    "trip_participants",
    "\n    up.full_name",
  ]) {
    assert.ok(!fn.includes(banned), `get_shared_trip leaks ${banned}`);
  }
  // Live position stays driver-trip-only.
  assert.ok(fn.includes("t.trip_mode = 'driver_carpool'"));
});

test("SOS is member-only, critical, deduped, and notifies admins", () => {
  for (const needle of [
    "'data_request', 'sos'",
    "CREATE OR REPLACE FUNCTION public.send_trip_sos(",
    "'sos',\n    'critical'",
    "interval '2 minutes'",
    "'admin' = ANY(role_flags)",
    "public.notify_push(",
    "GRANT EXECUTE ON FUNCTION public.send_trip_sos(UUID, DOUBLE PRECISION, DOUBLE PRECISION)",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
  const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.send_trip_sos"));
  assert.ok(fn.includes("trip_share_caller_is_member"));
  assert.ok(fn.includes("not_trip_member"));
});

test("legacy permanent share-token RPC is restricted and not anon", () => {
  const fn = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.get_trip_by_share_token"),
  );
  assert.ok(fn.includes("t.status IN ('matching', 'locked', 'boarding', 'in_progress')"));
  assert.ok(
    fn.includes(
      "REVOKE ALL ON FUNCTION public.get_trip_by_share_token(text)\n  FROM PUBLIC, anon;",
    ),
  );
  assert.ok(bundle.includes("REVOKE ALL ON FUNCTION public.get_trip_by_share_token(text)"));
});

test("client wires SOS + share into the lobby and the public page", () => {
  const actions = read("src/components/TripSafetyActions.tsx");
  assert.ok(actions.includes('db.rpc("send_trip_sos"'));
  assert.ok(actions.includes('db.rpc("create_trip_share_link"'));
  assert.ok(actions.includes('db.rpc("revoke_trip_share_link"'));
  assert.ok(actions.includes("/trips/track/?t=${token}"));
  assert.ok(actions.includes("طوارئ SOS"));
  assert.ok(actions.includes("شارك رحلتك"));
  // Honest copy: never claims the app contacts emergency services.
  assert.ok(actions.includes("مش بيتصل بالطوارئ"));

  const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");
  assert.ok(lobby.includes("<TripSafetyActions"));

  const track = read("src/app/trips/track/page.tsx");
  assert.ok(track.includes('db.rpc("get_shared_trip"'));
  assert.ok(track.includes("اللينك ده خلص"));

  const admin = read("src/components/AdminSafetyReports.tsx");
  assert.ok(admin.includes('sos: "SOS من داخل الرحلة"'));
});

test("safety actions are reachable at meetup, SOS can be re-sent, expiry is shown", () => {
  const actions = read("src/components/TripSafetyActions.tsx");
  // After a sent SOS the rider can file a fresh report later in the
  // same trip without reloading, and 122 stays one tap away.
  assert.ok(actions.includes("ابعت بلاغ جديد"));
  assert.ok(actions.includes('onClick={() => setSosState("idle")}'));
  assert.ok((actions.match(/href="tel:122"/g) ?? []).length >= 2);
  // The creator sees when the temporary link stops working.
  assert.ok(actions.includes("expires_at"));
  assert.ok(actions.includes("اللينك شغال لحد"));

  // The meetup/boarding screen mounts the same actions behind the
  // same member gate as the lobby (creator or confirmed/arrived/
  // boarded), hidden once the trip window expired or the trip closed.
  const meetup = read("src/app/trips/[id]/meetup/ClientPage.tsx");
  assert.ok(meetup.includes("<TripSafetyActions"));
  assert.ok(meetup.includes('["confirmed", "arrived_meetup", "boarded"]'));
  assert.ok(meetup.includes("!tripExpired"));
  assert.ok(meetup.includes("!tripClosed"));
});

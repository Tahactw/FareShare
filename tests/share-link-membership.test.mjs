// Contract: a family-share link must die when its creator leaves,
// is removed, or switches trips. get_shared_trip rechecks membership
// at read time, a participant trigger revokes on exit (no resurrect
// on rejoin), and the migration backfills already-orphaned links.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL(
    "../migrations/20261218220000_share_link_membership_recheck.sql",
    import.meta.url,
  ),
  "utf8",
);
const bundle = readFileSync(
  new URL("../supabase/01_schema_bundle.sql", import.meta.url),
  "utf8",
);

test("get_shared_trip rechecks link creator membership at read time", () => {
  const fn = migration.slice(
    migration.indexOf("CREATE OR REPLACE FUNCTION public.get_shared_trip"),
    migration.indexOf("REVOKE ALL ON FUNCTION public.get_shared_trip"),
  );
  assert.ok(fn.includes("t.creator_id = link.created_by"));
  assert.ok(fn.includes("tp.user_id = link.created_by"));
  assert.ok(
    fn.includes("tp.status IN ('confirmed', 'arrived_meetup', 'boarded')"),
  );
  // check_trip_participant is caller-pinned (20261218020000); using
  // it here would false-negative participant links on the anon read.
  assert.ok(!fn.includes("check_trip_participant("));
  // Prior gates preserved: expiry, revocation, trip status, and the
  // driver-only fresh live position.
  for (const needle of [
    "link.revoked_at IS NULL",
    "link.expires_at > now()",
    "t.status IN ('matching', 'locked', 'boarding', 'in_progress')",
    "pos.updated_at > now() - interval '15 minutes'",
    "t.trip_mode = 'driver_carpool'",
  ]) {
    assert.ok(fn.includes(needle), `get_shared_trip missing ${needle}`);
  }
  // Still no private data in the public projection.
  for (const banned of ["phone", "plate", "destination_point"]) {
    assert.ok(!fn.includes(banned), `get_shared_trip leaks ${banned}`);
  }
});

test("participant exit revokes links in the same transaction", () => {
  assert.ok(
    migration.includes(
      "CREATE TRIGGER trip_participants_revoke_share_links_on_exit",
    ),
  );
  assert.ok(
    migration.includes(
      "AFTER UPDATE OF status OR DELETE ON public.trip_participants",
    ),
  );
  assert.ok(
    migration.includes(
      "OLD.status IN ('confirmed', 'arrived_meetup', 'boarded')",
    ),
  );
  assert.ok(
    migration.includes(
      "NEW.status NOT IN ('confirmed', 'arrived_meetup', 'boarded')",
    ),
  );
});

test("backfill revokes already-orphaned live links", () => {
  const backfill = migration.slice(migration.indexOf("-- Backfill:"));
  assert.ok(backfill.includes("UPDATE public.trip_share_links link"));
  assert.ok(backfill.includes("link.revoked_at IS NULL"));
  assert.ok(backfill.includes("t.creator_id <> link.created_by"));
  assert.ok(backfill.includes("NOT EXISTS"));
});

test("bundle carries the recheck as the last get_shared_trip", () => {
  const last = bundle.lastIndexOf(
    "CREATE OR REPLACE FUNCTION public.get_shared_trip",
  );
  assert.ok(last > 0);
  const tail = bundle.slice(last);
  assert.ok(tail.includes("t.creator_id = link.created_by"));
  assert.ok(
    tail.includes("trip_participants_revoke_share_links_on_exit"),
  );
});

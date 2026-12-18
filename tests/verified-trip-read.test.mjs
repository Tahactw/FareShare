// Contract: a verified student reads a trip directly only pre-join
// (matching, window open), as its creator, as a non-cancelled
// participant, or as admin. The old blanket policy exposed every
// trip in every status (exact destination, route, gender policy)
// to every verified account forever.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218330000_verified_trip_read_narrowing.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("verified trip read is pre-join, creator, participant, or admin", () => {
  for (const sql of [migration, bundle]) {
    assert.ok(
      sql.includes(
        'CREATE POLICY "Verified students read active matching trips"',
      ),
    );
    assert.ok(sql.includes("public.current_user_is_admin()"));
    assert.ok(sql.includes("public.current_user_is_verified()"));
    assert.ok(
      sql.includes("(status = 'matching' AND departure_window_end > now())"),
    );
    assert.ok(sql.includes("creator_id = public.current_auth_user_id()"));
    assert.ok(sql.includes("public.check_trip_participant("));
    assert.ok(
      sql.includes(
        "ARRAY['requested', 'confirmed', 'arrived_meetup', 'boarded',",
      ),
    );
  }
});

test("blanket every-status verified read is gone from the migration", () => {
  assert.ok(
    !migration.includes(
      "status IN ('matching', 'locked', 'boarding', 'in_progress', 'completed', 'cancelled')",
    ),
  );
});

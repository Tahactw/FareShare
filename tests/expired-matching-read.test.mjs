// Contract: public (anon) and unverified-authenticated reads of
// matching trips end with the departure window. An expired matching
// trip must not stay world-readable (creator, exact destination
// point, route, gender policy) just because nothing auto-expires it.
// The creator keeps reading their own matching trip; verified
// members keep the wider verified policy.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218320000_expired_matching_trip_public_read.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("anon matching read requires an open departure window", () => {
  for (const sql of [migration, bundle]) {
    assert.ok(sql.includes("CREATE POLICY trips_select_anon_matching"));
    assert.ok(
      sql.includes(
        "USING (status = 'matching' AND departure_window_end > now())",
      ),
    );
  }
});

test("authenticated matching read is window-open or own trip", () => {
  for (const sql of [migration, bundle]) {
    assert.ok(
      sql.includes("CREATE POLICY trips_select_authenticated_matching"),
    );
    assert.ok(sql.includes("departure_window_end > now()"));
    assert.ok(
      sql.includes("OR creator_id = public.current_auth_user_id()"),
    );
  }
});

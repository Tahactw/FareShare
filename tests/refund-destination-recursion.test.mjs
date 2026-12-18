// Contract: refund-destination correction must not recurse.
// Cancelling current+future month creates 2 cancel_requested rows;
// the guard propagates a corrected destination to siblings with an
// inner UPDATE inside the BEFORE trigger. Without a depth gate the
// sibling propagates back before either write lands (stack-depth
// rollback, destination uncorrectable). Both the admin and driver
// correction branches must gate propagation on pg_trigger_depth()=1
// in the migration AND the schema bundle.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL(
    "../migrations/20261218190000_refund_destination_recursion.sql",
    import.meta.url,
  ),
  "utf8",
);
const bundle = readFileSync(
  new URL("../supabase/01_schema_bundle.sql", import.meta.url),
  "utf8",
);

function propagationBlocks(sql) {
  return sql.match(
    /UPDATE public\.driver_subscriptions\s+SET refund_instapay = NEW\.refund_instapay/g,
  ) ?? [];
}

test("migration gates both correction propagations on trigger depth", () => {
  assert.equal(propagationBlocks(migration).length, 2);
  assert.equal(
    (migration.match(/IF pg_trigger_depth\(\) = 1 THEN/g) ?? []).length,
    2,
  );
});

test("bundle carries the gated migration (last definition wins)", () => {
  // The bundle concatenates every migration, so older ungated
  // definitions remain above; the gated one must be present and
  // come after the 20261218150000 definition.
  assert.ok(
    (bundle.match(/IF pg_trigger_depth\(\) = 1 THEN/g) ?? []).length >= 2,
  );
  assert.ok(
    bundle.lastIndexOf("pg_trigger_depth") >
      bundle.lastIndexOf("refund proof/reference (issue #935"),
  );
});

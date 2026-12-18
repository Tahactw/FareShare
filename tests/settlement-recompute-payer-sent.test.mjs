// Settlement gross recompute at payer_sent (remy-work 2026-12-18).
//
// Gross was frozen at insert-time seats: insert pending with 2
// seats, leave, rejoin with 1 (or 3), and «دفعت» flipped the stale
// row to payer_sent at the old amount while the summary button
// promises the live share. Migration 20261218430000 recomputes
// gross/net/breakdown with the exact insert formula on payer
// pending -> payer_sent only; payer_sent/settled stay frozen, and
// a payer who left for good cannot flip a stale pending row.
// No database connection; live behavior is verified with rollback
// probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read("migrations/20261218430000_settlement_recompute_at_payer_sent.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("pending -> payer_sent recomputes gross from current seats", () => {
  const body = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.guard_settlement_update"),
  );
  const recomputeAt = body.indexOf("recomputed_at_payer_sent");
  assert.ok(recomputeAt > 0, "recompute marker present");
  // Recompute is scoped to the payer pending -> payer_sent edge,
  // after the unboarded gate, before the payee branch.
  const gateAt = body.indexOf(
    "IF OLD.status = 'pending' AND NEW.status = 'payer_sent' THEN\n      SELECT * INTO v_trip",
  );
  assert.ok(gateAt > 0 && gateAt < recomputeAt, "recompute gated on pending -> payer_sent");
  assert.ok(
    body.indexOf("ELSIF v_caller = OLD.payee_id THEN") > recomputeAt,
    "recompute lives in the payer branch",
  );
  for (const needle of [
    // Leaver who never rejoined cannot flip a stale pending row.
    "v_payer_status NOT IN\n              ('confirmed', 'arrived_meetup', 'boarded', 'completed')",
    "RAISE EXCEPTION 'invalid_settlement'",
    // Exact insert formulas, both modes.
    "v_gross := v_payer_seats * coalesce(v_trip.price_per_seat_egp, 0)",
    "v_gross := round((v_fare / v_boarded_seats * v_payer_seats) / 5) * 5",
    "NEW.gross_amount_egp := v_gross",
    "NEW.platform_fee_egp := 0",
    "NEW.net_payee_amount_egp := v_gross",
    // Dispute machinery from 20261218140000 kept verbatim.
    "v_withdraw_to := coalesce(",
    "RAISE EXCEPTION 'unboarded_rider'",
  ]) {
    assert.ok(body.includes(needle), `migration missing ${needle}`);
  }
  assert.ok(bundle.includes("recomputed_at_payer_sent"), "bundle missing recompute");
});

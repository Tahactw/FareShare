// Deterministic-order census (remy-work 2026-12-21): created_at
// defaults to now() — the transaction start — so rows inserted in
// one transaction share the exact timestamp, and Postgres returns
// ties in arbitrary order that can flip between polls. Every
// "latest vehicle/subscription/verification/intent" limit(1/4/8)
// pick and every limited list ordered by a non-unique column
// (created_at, departure_window_start, refund_disputed_at, name)
// therefore needs a same-direction unique tiebreak order (id, or
// blocked_id on user_blocks which has no id), like the admin
// queues, chat and subscription history already had. The one
// exemption is lobby participants ordered by user_id: UNIQUE
// (trip_id, user_id) plus the eq(trip_id) filter makes it unique.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = new URL("../src", import.meta.url).pathname;

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const ORDER =
  /\.order\(\s*(['"])([a-z_]+)\1,\s*\{\s*ascending:\s*(true|false|![a-zA-Z]+)\s*\}\s*\)/g;
const TIEBREAKS = new Set(["id", "blocked_id"]);
const EXEMPT = new Set(["user_id"]);

test("every non-unique .order() is followed by a unique tiebreak", () => {
  const offenders = [];
  let orderCount = 0;
  for (const file of sourceFiles(SRC)) {
    const src = readFileSync(file, "utf8");
    const orders = [...src.matchAll(ORDER)];
    orderCount += orders.length;
    orders.forEach((match, index) => {
      const column = match[2];
      if (TIEBREAKS.has(column) || EXEMPT.has(column)) return;
      const next = orders[index + 1];
      // The tiebreak must be the very next .order() in the same
      // chain: nothing but whitespace between the two calls.
      const between = next
        ? src.slice(match.index + match[0].length, next.index)
        : "";
      if (!next || !TIEBREAKS.has(next[2]) || between.trim() !== "") {
        offenders.push(
          `${file.slice(SRC.length + 1)}: .order("${column}") lacks tiebreak`,
        );
      }
    });
  }
  assert.ok(orderCount > 50, `census saw only ${orderCount} orders`);
  assert.deepEqual(offenders, []);
});

// Contract: cancel_trip_reservation is retired. No client calls
// it (the lobby leaves via leave_trip), but while EXECUTE stayed
// granted to authenticated any signed-in rider could call it
// directly and free a seat without offer_next_waitlisted --
// bypassing the waitlist queue and stranding the head waiter,
// the same class fixed in 20261218210000 / 20261218240000.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218250000_retire_cancel_trip_reservation.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("execute is revoked from public, anon and authenticated", () => {
  const revoke =
    "REVOKE ALL ON FUNCTION public.cancel_trip_reservation(UUID)\n  FROM PUBLIC, anon, authenticated;";
  assert.ok(migration.includes(revoke), "migration revoke missing");
  assert.ok(
    bundle.includes(revoke),
    "bundle missing revoke — regenerate with node supabase/bundle.mjs --write",
  );
  // The retire migration must come after the original grant in the
  // bundle, or a fresh install would re-grant after revoking.
  assert.ok(
    bundle.lastIndexOf("cancel_trip_reservation") >
      bundle.indexOf(
        "GRANT EXECUTE ON FUNCTION public.cancel_trip_reservation(UUID)",
      ),
  );
});

test("no client code calls the retired RPC; leave_trip is the path", () => {
  const srcFiles = readdirSync(path.join(root, "src"), {
    recursive: true,
  }).filter((f) => /\.(tsx?|jsx?)$/.test(f));
  assert.ok(srcFiles.length > 50, "src census unexpectedly small");
  for (const file of srcFiles) {
    const text = read(path.join("src", file));
    assert.ok(
      !text.includes("cancel_trip_reservation"),
      `${file} still references the retired RPC`,
    );
  }
  const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");
  assert.match(lobby, /rpc\('leave_trip'/);
});

// Contract: the departure-room surface is retired. Taha closed
// #10 (sonar + lobby are the gathering route) and no client code
// references the room RPCs or tables, but while EXECUTE stayed
// granted to authenticated any signed-in student could run the
// parallel room flow directly through PostgREST, bypassing the
// sonar/lobby rules (waitlist offers, one-active-trip).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218260000_retire_departure_rooms.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const REVOKES = [
  "REVOKE ALL ON FUNCTION public.join_or_create_room(TEXT)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.convert_room_to_trip(UUID, UUID)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.leave_room(UUID)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.kick_member(UUID, TEXT)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.set_room_meetup(UUID, UUID)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.list_open_rooms()\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON FUNCTION public.is_departure_room_member(UUID)\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON TABLE public.departure_rooms\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON TABLE public.departure_room_members\n  FROM PUBLIC, anon, authenticated;",
  "REVOKE ALL ON TABLE public.departure_room_messages\n  FROM PUBLIC, anon, authenticated;",
];

test("execute/table access is revoked from public, anon and authenticated", () => {
  for (const revoke of REVOKES) {
    assert.ok(migration.includes(revoke), `migration missing: ${revoke}`);
    assert.ok(
      bundle.includes(revoke),
      `bundle missing revoke — regenerate with node supabase/bundle.mjs --write: ${revoke}`,
    );
  }
  // The retire migration must come after the original grants in
  // the bundle, or a fresh install would re-grant after revoking.
  assert.ok(
    bundle.lastIndexOf("join_or_create_room") >
      bundle.indexOf(
        "GRANT EXECUTE ON FUNCTION public.join_or_create_room(TEXT)",
      ),
  );
  assert.ok(
    bundle.lastIndexOf("departure_room_messages") >
      bundle.indexOf(
        "GRANT SELECT, INSERT ON public.departure_room_messages",
      ),
  );
});

test("no client code references the retired room surface", () => {
  const srcFiles = readdirSync(path.join(root, "src"), {
    recursive: true,
  }).filter((f) => /\.(tsx?|jsx?)$/.test(f));
  assert.ok(srcFiles.length > 50, "src census unexpectedly small");
  const banned = [
    "join_or_create_room",
    "convert_room_to_trip",
    "leave_room",
    "kick_member",
    "set_room_meetup",
    "list_open_rooms",
    "departure_room",
  ];
  for (const file of srcFiles) {
    const text = read(path.join("src", file));
    for (const name of banned) {
      assert.ok(
        !text.includes(name),
        `${file} still references the retired room surface (${name})`,
      );
    }
  }
});

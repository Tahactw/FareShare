// Contract: grants must not exceed the RLS policy surface, and
// new tables/sequences must not auto-grant to anon/authenticated
// via default privileges (root cause of the 20261218530000 anon
// cleanup). Future tables need an explicit GRANT in their
// migration, like every RPC already does.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219000000_grant_surface_alignment.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("migration revokes the two policy-less authenticated grants", () => {
  assert.ok(
    migration.includes(
      "REVOKE DELETE ON TABLE public.driver_subscriptions FROM authenticated;",
    ),
  );
  assert.ok(
    migration.includes(
      "REVOKE UPDATE ON TABLE public.user_blocks FROM authenticated;",
    ),
  );
});

test("migration revokes sequence grants and default auto-grants", () => {
  assert.ok(
    migration.includes(
      "REVOKE ALL ON SEQUENCE public.creation_rate_log_id_seq",
    ),
  );
  assert.ok(
    migration.includes(
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public\n  REVOKE ALL ON TABLES FROM anon, authenticated;",
    ),
  );
  assert.ok(
    migration.includes(
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public\n  REVOKE ALL ON SEQUENCES FROM anon, authenticated;",
    ),
  );
});

test("migration grants nothing and touches no service_role defaults", () => {
  assert.ok(!/^\s*GRANT/m.test(migration));
  assert.ok(!migration.includes("service_role;"));
  // Public-read tables stay untouched.
  assert.ok(!migration.includes("public.campuses"));
  assert.ok(!migration.includes("public.trips"));
});

test("bundle carries the alignment", () => {
  assert.ok(bundle.includes("20261219000000_grant_surface_alignment.sql"));
  assert.ok(
    bundle.includes(
      "REVOKE DELETE ON TABLE public.driver_subscriptions FROM authenticated;",
    ),
  );
});

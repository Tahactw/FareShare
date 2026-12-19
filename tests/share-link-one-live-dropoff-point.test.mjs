// Contract: one live family-share link per member per trip at
// the table (rotation/revoke in the RPCs is not the only
// guard), and the legacy dropoff_point stays NULL -- dropoff
// is the corridor label only, no writer/reader uses the point.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219380000_share_link_one_live_dropoff_point_null.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("partial unique index pins one live share link per member+trip", () => {
  const arm =
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_one_live_per_member";
  assert.ok(migration.includes(arm));
  assert.ok(migration.includes("ON public.trip_share_links (trip_id, created_by)"));
  assert.ok(migration.includes("WHERE revoked_at IS NULL"));
  assert.ok(bundle.includes("idx_share_links_one_live_per_member"));
});

test("dropoff_point is pinned NULL at the table", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_participants_dropoff_point_null",
    ),
  );
  assert.ok(migration.includes("CHECK (dropoff_point IS NULL)"));
  assert.ok(bundle.includes("chk_participants_dropoff_point_null"));
});

test("no src writer or reader touches dropoff_point", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
    );
  for (const file of walk(path.join(root, "src"))) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    assert.ok(
      !readFileSync(file, "utf8").includes("dropoff_point"),
      file,
    );
  }
});

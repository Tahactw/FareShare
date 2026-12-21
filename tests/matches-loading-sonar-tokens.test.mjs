// Regression coverage for issue #1342: the /matches loading skeleton
// hardcoded its sonar rings as rgba(255,150,5,0.11/0.16/0.22) while
// the live /matches sonar already uses color-mix over --fs-brand at
// the same alphas. The skeleton now mirrors the live rings exactly.
// Same-class audit: the identical brand rgba also remained in
// admin/verifications (0.45 border), commute/new (6x 0.08 pressed
// chip bg), AdminSafetyReports (0.55 border) and TripLiveTracking
// (0.4 border); all now use the same color-mix form, so no .tsx
// hardcodes 255,150,5. (--fs-brand matches the live sonar; its
// identical alias --fs-orange was purged 2026-12-20.)
// Issue #1346 then removed the last five raw rgba in .tsx (danger/
// success shadows, borders and bg in admin/verifications,
// AdminSafetyReports and DriverSubscriptionHistory) with the same
// color-mix form over --fs-danger/--fs-success, so the guard below
// now asserts zero raw rgb()/rgba() in any .tsx.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const loading = read("src/app/matches/loading.tsx");
const matches = read("src/app/matches/page.tsx");

const RINGS = [11, 16, 22].map(
  (pct) => `border-[color-mix(in_srgb,var(--fs-brand)_${pct}%,transparent)]`,
);

function tsxFiles(dir) {
  return readdirSync(new URL(`../${dir}`, import.meta.url), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

test("matches loading skeleton has no raw rgba/hex, rings mirror live sonar", () => {
  assert.deepEqual(loading.match(/\brgba?\(/g) ?? [], [], "rgba");
  assert.deepEqual(
    loading.match(/\[#[0-9A-Fa-f]{3,8}\]|fill="#[0-9A-Fa-f]+"/g) ?? [],
    [],
    "hex",
  );
  for (const ring of RINGS) {
    assert.equal(loading.split(ring).length - 1, 1, `loading ${ring}`);
    assert.ok(matches.includes(ring), `live sonar ${ring}`);
  }
});

test("no .tsx hardcodes the brand rgba, audit usages match census", () => {
  const sources = tsxFiles("src").map((path) => [path, read(path)]);
  assert.ok(sources.length > 0, "tsx files found");
  for (const [path, source] of sources) {
    assert.ok(!source.includes("255,150,5"), path);
    assert.ok(!source.includes("255, 150, 5"), path);
  }
  const all = sources.map(([, source]) => source).join("\n");
  const usages = {
    "aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)]": 8, // +2 أخرى chips 2026-12-20,
    "border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)]": 6, // TripLiveTracking + 5 pre-existing (lobby status pill border removed in #1451 redesign)
    "border-[color-mix(in_srgb,var(--fs-brand)_45%,transparent)]": 1, // admin/verifications (HomeClient active card -> success border #1543)
    "border-[color-mix(in_srgb,var(--fs-brand)_55%,transparent)]": 1, // AdminSafetyReports
  };
  for (const [utility, count] of Object.entries(usages)) {
    assert.equal(all.split(utility).length - 1, count, utility);
  }
});

test("no .tsx hardcodes raw rgb()/rgba() (#1346 danger/success)", () => {
  const sources = tsxFiles("src").map((path) => [path, read(path)]);
  assert.ok(sources.length > 0, "tsx files found");
  for (const [path, source] of sources) {
    assert.deepEqual(source.match(/\brgba?\(/g) ?? [], [], path);
  }
  const all = sources.map(([, source]) => source).join("\n");
  const usages = {
    "shadow-[0_8px_20px_-8px_color-mix(in_srgb,var(--fs-success)_70%,transparent)]": 1,
    "shadow-[0_8px_20px_-8px_color-mix(in_srgb,var(--fs-danger)_70%,transparent)]": 1,
    "border-[color-mix(in_srgb,var(--fs-danger)_35%,transparent)]": 2,
    "bg-[color-mix(in_srgb,var(--fs-danger)_10%,transparent)]": 1,
  };
  for (const [utility, count] of Object.entries(usages)) {
    assert.equal(all.split(utility).length - 1, count, utility);
  }
});

// Regression coverage for issue #1342: the /matches loading skeleton
// hardcoded its sonar rings as rgba(255,150,5,0.11/0.16/0.22) while
// the live /matches sonar already uses color-mix over --fs-brand at
// the same alphas. The skeleton now mirrors the live rings exactly.
// Same-class audit: the identical brand rgba also remained in
// admin/verifications (0.45 border), commute/new (6x 0.08 pressed
// chip bg), AdminSafetyReports (0.55 border) and TripLiveTracking
// (0.4 border); all now use the same color-mix form, so no .tsx
// hardcodes 255,150,5. (--fs-brand and --fs-orange carry identical
// values in both themes; --fs-brand matches the live sonar.)
// Remaining raw rgba in .tsx are danger/success hues, out of scope.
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
    "aria-pressed:!bg-[color-mix(in_srgb,var(--fs-brand)_8%,transparent)]": 6,
    "border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)]": 7, // TripLiveTracking + 6 pre-existing
    "border-[color-mix(in_srgb,var(--fs-brand)_45%,transparent)]": 2, // admin/verifications + HomeClient
    "border-[color-mix(in_srgb,var(--fs-brand)_55%,transparent)]": 1, // AdminSafetyReports
  };
  for (const [utility, count] of Object.entries(usages)) {
    assert.equal(all.split(utility).length - 1, count, utility);
  }
});

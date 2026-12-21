// Regression coverage for issue #1336: danger-alert surfaces used
// hardcoded rgba(248,113,113,*) border/background utilities across
// DriverSubscriptionCard, commute/new, driver/vehicles, profile and
// trips/mine, bypassing Design Tokens v3.0. Same-class audit also
// found the identical surface in AdminDriverSubscriptions and the
// 0.08-bg / 0.4-border variant in TripLiveTracking; all now use
// --fs-danger-alert-* tokens whose values are the exact former rgba
// in BOTH themes (pixel-identical dark/light). The existing
// --fs-danger-bg/-border could not be reused: dark bg alpha is 0.14
// (not 0.10) and both flip in light (#FEF2F2 / #FECACA). No
// allowlist: every .tsx under src/ is scanned. Static source scan
// only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const globals = read("src/app/globals.css");

const TOKENS = {
  "--fs-danger-alert-bg": "rgba(248,113,113,0.10)",
  "--fs-danger-alert-bg-strong": "rgba(248,113,113,0.12)",
  "--fs-danger-alert-bg-faint": "rgba(248,113,113,0.08)",
  "--fs-danger-alert-border": "rgba(248,113,113,0.35)",
  "--fs-danger-alert-border-strong": "rgba(248,113,113,0.4)",
};

// Expected utility usages after tokenizing (former hardcoded counts).
const USAGES = {
  "bg-[var(--fs-danger-alert-bg)]": 18, // 17x 0.10 + 1x 0.1 (trips/mine chip)
  "bg-[var(--fs-danger-alert-bg-strong)]": 6, // profile 0.12 + drawer safety/logout #1543
  "bg-[var(--fs-danger-alert-bg-faint)]": 7, // TripLiveTracking 0.08
  "border-[var(--fs-danger-alert-border)]": 16, // 0.35
  "border-[var(--fs-danger-alert-border-strong)]": 4, // TripLiveTracking 0.4
};

function tsxFiles(dir) {
  return readdirSync(new URL(`../${dir}`, import.meta.url), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

test("no .tsx hardcodes the danger-alert rgba, token usages match census", () => {
  const sources = tsxFiles("src").map((path) => [path, read(path)]);
  assert.ok(sources.length > 0, "tsx files found");
  for (const [path, source] of sources) {
    assert.ok(!source.includes("248,113,113"), path);
    assert.ok(!source.includes("248, 113, 113"), path);
  }
  const all = sources.map(([, source]) => source).join("\n");
  for (const [utility, count] of Object.entries(USAGES)) {
    assert.equal(all.split(utility).length - 1, count, utility);
  }
});

test("danger-alert tokens keep the exact former values in both themes", () => {
  for (const [token, value] of Object.entries(TOKENS)) {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const defs = [
      ...globals.matchAll(new RegExp(`${token}:\\s*(${escaped});`, "g")),
    ].map((m) => m[1]);
    assert.deepEqual(defs, [value, value], token);
  }
});

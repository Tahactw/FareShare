// Regression coverage: the three overlay components (notifications
// inbox sheet, push opt-in sheet, install banner/sheet) must not
// hardcode the old dark hex palette (#1A2326 sheet, #232F33 alt,
// #2F3F44 border, #F2F6F7 text, ...) that only flipped in light theme
// via the legacy remap block in globals.css. Every surface/border/text
// colour comes from DS v2 --fs-* tokens (Gemini GO-WITH-CHANGES,
// remy-work 2026-12-20: sheet/banner containers take
// --fs-surface-alt for overlay elevation, insets --fs-surface /
// --fs-bg, badge ring --fs-surface as a cutout; the brand shadow
// brand shadow tokenized in #1312 as color-mix on --fs-brand, 25%).
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = {
  bell: "../src/components/NotificationsBell.tsx",
  push: "../src/components/PushNotifications.tsx",
  install: "../src/components/InstallApp.tsx",
};
const src = Object.fromEntries(
  Object.entries(files).map(([k, p]) => [
    k,
    readFileSync(new URL(p, import.meta.url), "utf8"),
  ]),
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

test("overlay components have zero hardcoded old-palette hex classes", () => {
  const oldPalette =
    /(?:bg|text|border|divide|hover:bg|hover:text|hover:border)-\[#(?:1A2326|232F33|12181A|2F3F44|F2F6F7|9BAEB3|FFB03A|171717|161E21|F08C00)\]/g;
  for (const [name, code] of Object.entries(src)) {
    assert.deepEqual(code.match(oldPalette) ?? [], [], name);
    assert.deepEqual(
      code.match(/bg-\[rgba\(255,150,5,/g) ?? [],
      [],
      `${name} orange tint must use --fs-orange-soft`,
    );
  }
});

test("containers use surface-alt elevation, insets surface/bg", () => {
  // Counts include pre-existing hover:bg / toggle-track surface-alt uses.
  assert.equal(src.bell.match(/bg-\[var\(--fs-surface-alt\)\]/g)?.length, 3);
  assert.equal(src.push.match(/bg-\[var\(--fs-surface-alt\)\]/g)?.length, 3);
  assert.equal(
    src.install.match(/bg-\[var\(--fs-surface-alt\)\]/g)?.length,
    4,
  );
  for (const code of Object.values(src)) {
    assert.match(code, /bg-\[var\(--fs-surface\)\]/);
    assert.match(code, /bg-\[var\(--fs-bg\)\]/);
    assert.match(code, /border-\[var\(--fs-border\)\]/);
    assert.match(code, /text-\[var\(--fs-text\)\]/);
    assert.match(code, /text-\[var\(--fs-text-muted\)\]/);
    assert.match(code, /text-\[var\(--fs-brand-text\)\]/);
    assert.match(code, /bg-\[var\(--fs-brand\)\]/);
    assert.match(code, /text-\[var\(--fs-on-brand\)\]/);
    assert.match(code, /bg-\[var\(--fs-orange-soft\)\]/);
  }
});

test("badge ring is a surface cutout, brand shadow stays", () => {
  assert.match(src.bell, /border-2 border-\[var\(--fs-surface\)\]/);
  assert.match(src.push, /shadow-\[color:color-mix\(in_srgb,var\(--fs-brand\)_25%,transparent\)\]/);
  assert.match(src.install, /shadow-\[color:color-mix\(in_srgb,var\(--fs-brand\)_25%,transparent\)\]/);
});

test("tokens used exist in both themes", () => {
  for (const token of [
    "surface",
    "surface-alt",
    "bg",
    "border",
    "text",
    "text-muted",
    "brand",
    "brand-text",
    "brand-hover",
    "on-brand",
    "orange-soft",
  ]) {
    const occurrences =
      globals.match(new RegExp(`--fs-${token}:`, "g")) ?? [];
    assert.ok(
      occurrences.length >= 2,
      `--fs-${token} must be defined for dark and light`,
    );
  }
});

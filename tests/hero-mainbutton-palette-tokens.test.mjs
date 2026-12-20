// Regression coverage for issue #1324: HeroDecor carried an off-brand
// violet glow and MainButton's logo gradient stops drifted from the
// brand gradient token (redder end stop than any brand token). The
// glow now uses --fs-brand at the same 20% alpha via color-mix, the
// white/10 hero overlays use --fs-hero-dark-soft (exact
// rgba(255,255,255,0.10) in both themes), and the logo stops read the
// --fs-brand-grad-start/-end tokens composing --fs-brand-grad (#1355;
// drift guard in tests/mainbutton-brand-grad-tokens.test.mjs). Audit
// extra, same class: public/icons/logo.svg is the same
// logo as a static asset and carried the identical drifted stops, so
// it mirrors the same token values. No allowlist. Static source scan
// only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const hero = read("src/components/HeroDecor.tsx");
const mainButton = read("src/components/MainButton.tsx");
const logo = read("public/icons/logo.svg");

// 6/8-digit hex only: shorter matches are issue refs in comments.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;
const BANNED = /#(?:8B5CF6|FFB703|FF8800|E8451E)\b/gi;

test("off-brand hexes are gone from HeroDecor, MainButton and logo.svg", () => {
  for (const [name, source] of [
    ["HeroDecor", hero],
    ["MainButton", mainButton],
    ["logo.svg", logo],
  ]) {
    assert.deepEqual(source.match(BANNED) ?? [], [], name);
  }
});

test("HeroDecor has zero hardcoded hex/rgba/palette classes", () => {
  assert.deepEqual(hero.match(HEX) ?? [], [], "hex");
  assert.deepEqual(hero.match(RGBA) ?? [], [], "rgba");
  assert.deepEqual(hero.match(PALETTE) ?? [], [], "palette");
  assert.equal(
    hero.split("bg-[color-mix(in_srgb,var(--fs-brand)_20%,transparent)]")
      .length - 1,
    1,
    "brand glow at former 20% alpha",
  );
  assert.equal(
    hero.split("bg-[var(--fs-hero-dark-soft)]").length - 1,
    1,
    "hero soft fill",
  );
  assert.equal(
    hero.split("border-[var(--fs-hero-dark-soft)]").length - 1,
    1,
    "hero soft ring",
  );
});

test("logo gradient stops are the effective --fs-brand-grad values", () => {
  assert.deepEqual(
    [...mainButton.matchAll(/stopColor="([^"]+)"/g)].map((m) => m[1]),
    ["var(--fs-brand-grad-start)", "var(--fs-brand-grad-end)"],
    "MainButton stops",
  );
  assert.deepEqual(
    [...logo.matchAll(/stop-color="(#[0-9A-Fa-f]{6})"/g)].map((m) => m[1]),
    ["#FFA31A", "#E87D00"],
    "logo.svg stops",
  );
});

// Regression coverage for issue #1355: MainButton's logo gradient
// stops hardcoded the effective --fs-brand-grad hexes with only a
// comment asking editors to keep them in sync, so a future token
// change would silently leave the logo stale (the drift class
// #1324/#1351 closed elsewhere). The stops now read new
// --fs-brand-grad-start/-end tokens, and --fs-brand-grad itself is
// composed from those same tokens, so there is one source of truth.
// Census of the same manual-sync pattern: public/icons/logo.svg is a
// static asset that cannot read CSS variables, so its stops are
// guarded here against the token values; src/lib/theme.ts
// THEME_COLORS duplicates the --fs-bg canvas values for the PWA
// theme-color meta (set before CSS applies), guarded here against
// the --fs-bg definitions. BrandMark already reads
// --fs-brandmark-grad-start/-end via stopColor var(). Static source
// scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const css = read("src/app/globals.css");
const mainButton = read("src/components/MainButton.tsx");
const logo = read("public/icons/logo.svg");
const theme = read("src/lib/theme.ts");

function tokenDefs(token) {
  return [...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, "g"))].map(
    (m) => m[1].trim(),
  );
}

test("brand gradient stop tokens are exact and identical in both themes", () => {
  // Redesign :root (dark/default) first, light block second; the
  // gradient never flipped, so both themes hold the former stops.
  assert.deepEqual(tokenDefs("--fs-brand-grad-start"), [
    "#FFA31A",
    "#FFA31A",
  ]);
  assert.deepEqual(tokenDefs("--fs-brand-grad-end"), ["#E87D00", "#E87D00"]);
});

test("effective --fs-brand-grad is composed from the stop tokens", () => {
  const defs = tokenDefs("--fs-brand-grad");
  assert.ok(defs.length >= 1, "--fs-brand-grad defined");
  // Last definition wins the cascade (redesign override block); the
  // earlier base definition is shadowed by it.
  assert.equal(
    defs[defs.length - 1],
    "linear-gradient(135deg, var(--fs-brand-grad-start) 0%, var(--fs-brand-grad-end) 100%)",
  );
});

test("MainButton stops read the tokens, with no hardcoded hex left", () => {
  assert.deepEqual(
    [...mainButton.matchAll(/stopColor="([^"]+)"/g)].map((m) => m[1]),
    ["var(--fs-brand-grad-start)", "var(--fs-brand-grad-end)"],
  );
  assert.deepEqual(mainButton.match(/#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g) ?? [], []);
});

test("static logo.svg stops match the token values", () => {
  assert.deepEqual(
    [...logo.matchAll(/stop-color="(#[0-9A-Fa-f]{6})"/g)].map((m) =>
      m[1].toUpperCase(),
    ),
    [
      tokenDefs("--fs-brand-grad-start")[0].toUpperCase(),
      tokenDefs("--fs-brand-grad-end")[0].toUpperCase(),
    ],
  );
});

test("theme.ts THEME_COLORS match --fs-bg definitions", () => {
  const colors = Object.fromEntries(
    [...theme.matchAll(/(dark|light):\s*"(#[0-9A-Fa-f]{6})"/g)].map((m) => [
      m[1],
      m[2].toUpperCase(),
    ]),
  );
  const bgDefs = tokenDefs("--fs-bg").map((v) => v.toUpperCase());
  assert.ok(bgDefs.includes(colors.dark), `dark ${colors.dark} in --fs-bg`);
  assert.ok(bgDefs.includes(colors.light), `light ${colors.light} in --fs-bg`);
});

test("static logo.svg has no external reference (#1424)", () => {
  // The favicon SVG is loaded as an image, so browsers block external
  // resource loads inside it: a Google Fonts @import there was dead
  // weight and the only third-party URL in a static asset. The xmlns
  // namespace identifier is not a fetched reference, so strip it
  // before scanning. The 'Chewy', cursive fallback stack stays.
  const withoutXmlns = logo.replace(/xmlns="[^"]*"/g, "");
  assert.deepEqual(withoutXmlns.match(/https?:\/\/[^\s"'<>]+/g) ?? [], []);
  assert.ok(!logo.includes("@import"), "no @import in logo.svg");
  assert.ok(
    logo.includes("font-family: 'Chewy', cursive;"),
    "Chewy fallback stack unchanged",
  );
});

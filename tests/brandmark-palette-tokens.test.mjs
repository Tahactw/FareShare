// Regression coverage for issue #1329: BrandMark hardcoded its brand
// gradient stops (#FF9605 -> #E87D00) and route/dot colors (#171717,
// #FFFFFF) in SVG attributes, bypassing Design Tokens v3.0. They now
// reference --fs-brandmark-* tokens whose values are the exact former
// hexes in BOTH themes (pixel-identical dark/light; --fs-brand flips
// to #F58A00 in light and --fs-logo-ink flips, so neither could be
// reused without changing the mark). No allowlist. Static source
// scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const brandMark = read("src/components/BrandMark.tsx");
const globals = read("src/app/globals.css");

const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const TOKENS = {
  "--fs-brandmark-grad-start": "#FF9605",
  "--fs-brandmark-grad-end": "#E87D00",
  "--fs-brandmark-ink": "#171717",
  "--fs-brandmark-dot": "#FFFFFF",
};

test("BrandMark has zero hardcoded hex and uses the brandmark tokens", () => {
  assert.deepEqual(brandMark.match(HEX) ?? [], [], "hex");
  for (const token of Object.keys(TOKENS)) {
    assert.ok(brandMark.includes(`var(${token})`), token);
  }
  assert.equal(
    brandMark.split("var(--fs-brandmark-ink)").length - 1,
    2,
    "route stroke + start dot",
  );
});

test("brandmark tokens keep the exact former hexes in both themes", () => {
  for (const [token, hex] of Object.entries(TOKENS)) {
    const defs = [
      ...globals.matchAll(new RegExp(`${token}:\\s*(#[0-9A-Fa-f]{6})`, "g")),
    ].map((m) => m[1]);
    assert.deepEqual(defs, [hex, hex], token);
  }
});

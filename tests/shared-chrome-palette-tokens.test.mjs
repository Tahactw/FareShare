// Regression coverage for issue #1301: shared chrome (BottomNav,
// EmptyState, ThemeToggle) still carried hardcoded palette literals
// (rgba(255,150,5,...) brand tints/rings, bg-black/60 scrim,
// bg-[#FF9605] / text-[#171717] / hover:border-[#FF9605]), so light
// theme did not follow Design Tokens v3.0 there. Every colour now
// goes through an existing --fs-* token (no new tokens, globals.css
// untouched); brand alpha tints keep their exact alpha via color-mix
// on --fs-brand, the scrim uses --fs-scrim (rgba(0,0,0,0.60), exact).
// No allowlist. Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FILES = {
  bottomNav: "../src/components/BottomNav.tsx",
  emptyState: "../src/components/EmptyState.tsx",
  themeToggle: "../src/components/ThemeToggle.tsx",
};
const sources = Object.fromEntries(
  Object.entries(FILES).map(([name, path]) => [
    name,
    readFileSync(new URL(path, import.meta.url), "utf8"),
  ]),
);

// 6/8-digit hex only: 3-digit matches in these files are issue refs
// in comments (#945, ...), not colours.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;

test("shared chrome has zero hardcoded hex/rgba/palette classes", () => {
  for (const [name, source] of Object.entries(sources)) {
    assert.deepEqual(source.match(HEX) ?? [], [], `${name} hex`);
    assert.deepEqual(source.match(RGBA) ?? [], [], `${name} rgba`);
    assert.deepEqual(source.match(PALETTE) ?? [], [], `${name} palette`);
  }
});

test("shared chrome colours go through --fs-* tokens", () => {
  assert.ok(
    sources.bottomNav.includes(
      "bg-[color-mix(in_srgb,var(--fs-brand)_16%,transparent)]",
    ),
    "bottomNav brand tint",
  );
  assert.ok(
    sources.bottomNav.includes("bg-[var(--fs-scrim)]"),
    "bottomNav scrim",
  );
  assert.equal(
    sources.emptyState.split(
      "focus-visible:ring-[color-mix(in_srgb,var(--fs-brand)_35%,transparent)]",
    ).length - 1,
    2,
    "emptyState brand rings",
  );
  for (const cls of [
    "hover:border-[var(--fs-brand)]",
    "bg-[var(--fs-brand)]",
    "text-[var(--fs-on-brand)]",
  ]) {
    assert.ok(sources.themeToggle.includes(cls), `themeToggle ${cls}`);
  }
});

// Regression coverage for issue #1292: /matches still carried a
// hardcoded dark palette (text-[#9BAEB3], bg-[#FF9605] text-[#171717]
// CTAs, rgba(255,150,5,...) tints incl. the sonar rings, text-[#34D399],
// ring-slate-100, text-white on the teal bubble, bg-black/55 scrim),
// so light theme did not follow Design Tokens v3.0 on those surfaces.
// Every colour now goes through an existing --fs-* token (no new
// tokens, globals.css untouched); brand/teal alpha tints keep their
// exact alpha via color-mix on --fs-brand / --fs-teal, following the
// HomeClient precedent from #1284. No allowlist.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const matches = readFileSync(
  new URL("../src/app/matches/page.tsx", import.meta.url),
  "utf8",
);

// 6/8-digit hex only: 3-digit matches in this file are issue refs in
// comments (#814, #952, ...), not colours.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;

test("/matches page has zero hardcoded hex/rgba/palette classes", () => {
  assert.deepEqual(matches.match(HEX) ?? [], []);
  assert.deepEqual(matches.match(RGBA) ?? [], []);
  assert.deepEqual(matches.match(PALETTE) ?? [], []);
});

test("/matches colours go through --fs-* tokens", () => {
  for (const cls of [
    "text-[var(--fs-text-muted)]",
    "bg-[var(--fs-brand)]",
    "text-[var(--fs-on-brand)]",
    "hover:bg-[var(--fs-brand-hover)]",
    "text-[var(--fs-brand-text)]",
    "hover:text-[var(--fs-text)]",
    "text-[var(--fs-accent-text)]",
    "bg-[var(--fs-success)]",
    "text-[var(--fs-danger)]",
    "text-[var(--fs-on-success)]",
    "bg-[var(--fs-scrim)]",
    "shadow-[var(--fs-shadow-btn)]",
    "focus:ring-[var(--fs-border-strong)]",
    "bg-[color-mix(in_srgb,var(--fs-brand)_12%,transparent)]",
    "border-[color-mix(in_srgb,var(--fs-brand)_11%,transparent)]",
    "border-[color-mix(in_srgb,var(--fs-teal)_55%,transparent)]",
  ]) {
    assert.ok(matches.includes(cls), cls);
  }
});

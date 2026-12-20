// Regression coverage for issue #1284: HomeClient mixed --fs-* tokens
// with hardcoded dark-palette hexes (guest heading text-[#F2F6F7],
// text-[#9BAEB3] rows, bg-[#FF9605] text-[#171717] CTAs, bg-[#34D399]
// live dots, violet chip, avatar fills), so light theme put near-white
// text on light cards wherever the globals.css light-remap did not
// reach. Every colour now goes through a --fs-* token; the violet
// chip, avatar fills, scrim and bottom-bar shadow got tokens in both
// themes (dark = exact former hexes, light = former remap values,
// AA-checked). No allowlist: even the modal scrim is --fs-scrim.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const home = readFileSync(
  new URL("../src/app/home/HomeClient.tsx", import.meta.url),
  "utf8",
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

// 6/8-digit hex only: 3-digit matches in this file are issue refs in
// comments (#814, #952, ...), not colours.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;

test("HomeClient has zero hardcoded hex/rgba/palette classes", () => {
  assert.deepEqual(home.match(HEX) ?? [], []);
  assert.deepEqual(home.match(RGBA) ?? [], []);
  assert.deepEqual(home.match(PALETTE) ?? [], []);
});

test("HomeClient colours go through --fs-* tokens", () => {
  for (const cls of [
    "text-[var(--fs-text)]",
    "text-[var(--fs-text-muted)]",
    "bg-[var(--fs-brand)]",
    "text-[var(--fs-on-brand)]",
    "hover:bg-[var(--fs-brand-hover)]",
    "bg-[var(--fs-success)]",
    "text-[var(--fs-brand-text)]",
    "bg-[var(--fs-danger-bg)]",
    "text-[var(--fs-danger-text)]",
    "bg-[var(--fs-violet-bg)]",
    "text-[var(--fs-violet-text)]",
    "bg-[var(--fs-avatar-amber)]",
    "bg-[var(--fs-avatar-slate)]",
    "text-[var(--fs-on-avatar-slate)]",
    "bg-[var(--fs-scrim)]",
    "shadow-[var(--fs-shadow-bar)]",
  ]) {
    assert.ok(home.includes(cls), cls);
  }
});

test("new home tokens exist in both themes", () => {
  for (const token of [
    "--fs-violet-bg",
    "--fs-violet-text",
    "--fs-avatar-amber",
    "--fs-avatar-slate",
    "--fs-on-avatar-slate",
    "--fs-scrim",
    "--fs-shadow-bar",
  ]) {
    const occurrences = globals.match(new RegExp(`${token}:`, "g")) ?? [];
    assert.equal(occurrences.length, 2, `${token} in dark (:root) and light`);
  }
});

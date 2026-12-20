// Regression coverage for issue #1319: TripSafetyActions hardcoded
// #DC2626 (the light-theme danger red) seven times plus
// rgba(220,38,38,0.35/0.45) borders, so SOS/danger text, fills and
// borders rendered the darker light red on dark surfaces instead of
// the dark --fs-danger (#F87171). All spots now go through existing
// tokens (no new tokens, globals.css untouched): fills/text use
// --fs-danger, the 0.35 border uses --fs-danger-border (dark
// rgba(248,113,113,0.35), exact alpha), the 0.45 borders keep exact
// alpha via color-mix, and text on the solid danger fills uses
// --fs-on-danger (ink on the light dark-theme fill, white on the
// deep light-theme fill; audit extra, same class as #1265).
// No allowlist. Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../src/components/TripSafetyActions.tsx", import.meta.url),
  "utf8",
);

// 6/8-digit hex only: shorter matches are issue refs in comments.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;

const count = (needle) => source.split(needle).length - 1;

test("TripSafetyActions has zero hardcoded hex/rgba/palette classes", () => {
  assert.deepEqual(source.match(HEX) ?? [], [], "hex");
  assert.deepEqual(source.match(RGBA) ?? [], [], "rgba");
  assert.deepEqual(source.match(PALETTE) ?? [], [], "palette");
});

test("TripSafetyActions danger colours go through --fs-* tokens", () => {
  // #1464: the SOS entry is a quiet pill (danger text + 0.35 border
  // on a calm surface), so the only solid danger fill left is the
  // confirm button inside the panel it opens.
  assert.equal(count("bg-[var(--fs-danger)]"), 1, "danger fills");
  assert.equal(count("text-[var(--fs-danger)]"), 6, "danger text");
  assert.equal(
    count("text-[var(--fs-on-danger)]"),
    1,
    "text on danger fills",
  );
  assert.equal(
    count("border-[var(--fs-danger-border)]"),
    2,
    "0.35 danger border",
  );
  assert.equal(
    count("border-[color-mix(in_srgb,var(--fs-danger)_45%,transparent)]"),
    2,
    "0.45 danger borders",
  );
});

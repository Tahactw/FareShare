// Regression coverage for issue #1298: after #1292 tokenized
// /matches, the lobby and legal/safety pages still carried hardcoded
// palette literals (rgba(255,150,5,...) brand borders/rings,
// rgba(248,113,113,...) / rgba(220,38,38,...) danger surfaces,
// bg-[#FF9605] bullet dots, bg-[#047857] text-white own-message
// bubble), so light theme did not follow Design Tokens v3.0 there.
// Every colour now goes through an existing --fs-* token (no new
// tokens, globals.css untouched); brand alpha tints keep their exact
// alpha via color-mix on --fs-brand, danger surfaces use the
// --fs-danger-bg / --fs-danger-border alert tokens from #1264.
// AuthClient Google-logo SVG fills are brand artwork, out of scope.
// No allowlist. Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FILES = {
  lobby: "../src/app/trips/[id]/lobby/ClientPage.tsx",
  privacy: "../src/app/privacy/page.tsx",
  terms: "../src/app/terms/page.tsx",
  safety: "../src/app/safety/page.tsx",
};
const sources = Object.fromEntries(
  Object.entries(FILES).map(([name, path]) => [
    name,
    readFileSync(new URL(path, import.meta.url), "utf8"),
  ]),
);

// 6/8-digit hex only: 3-digit matches in these files are issue refs
// in comments (#952, #938, ...), not colours.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;

test("lobby + legal/safety pages have zero hardcoded hex/rgba/palette classes", () => {
  for (const [name, source] of Object.entries(sources)) {
    assert.deepEqual(source.match(HEX) ?? [], [], `${name} hex`);
    assert.deepEqual(source.match(RGBA) ?? [], [], `${name} rgba`);
    assert.deepEqual(source.match(PALETTE) ?? [], [], `${name} palette`);
  }
});

test("lobby + legal/safety colours go through --fs-* tokens", () => {
  for (const cls of [
    "border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)]",
    "ring-[color-mix(in_srgb,var(--fs-brand)_35%,transparent)]",
    "focus:ring-[color-mix(in_srgb,var(--fs-brand)_25%,transparent)]",
    "border-[var(--fs-danger-border)]",
    "bg-[var(--fs-danger-bg)]",
    // #1537 lobby redesign: own-message bubble is brand orange.
    "bg-[var(--fs-brand)]",
    "text-[var(--fs-on-brand)]",
  ]) {
    assert.ok(sources.lobby.includes(cls), `lobby ${cls}`);
  }
  for (const name of ["privacy", "terms", "safety"]) {
    assert.ok(sources[name].includes("bg-[var(--fs-brand)]"), `${name} dot`);
  }
  for (const name of ["privacy", "terms"]) {
    assert.ok(
      sources[name].includes(
        "border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)]",
      ),
      `${name} border`,
    );
  }
  assert.ok(
    sources.safety.includes("border-[var(--fs-danger-border)]"),
    "safety danger border",
  );
  assert.ok(
    sources.safety.includes("bg-[var(--fs-danger-bg)]"),
    "safety danger bg",
  );
});

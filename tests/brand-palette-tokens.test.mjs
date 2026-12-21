// Regression coverage for issue #1305: FaqList, HeaderNav,
// PullToRefresh and ScrollProgress still carried hardcoded brand
// palette literals (text-[#FF9605], ring-[#34D399],
// from-[#FF9605] to-[#FFB03A]), so light theme did not follow
// Design Tokens v3.0 there. Every colour now goes through an
// existing --fs-* token (no new tokens, globals.css untouched):
// --fs-brand is #FF9605 in dark, --fs-accent is #FFB03A in dark,
// and --fs-accent-text is #34D399 in dark; light theme uses the
// tokens' light values. No allowlist. Static source scan only:
// no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FILES = {
  faqList: "../src/components/FaqList.tsx",
  headerNav: "../src/components/HeaderNav.tsx",
  pullToRefresh: "../src/components/PullToRefresh.tsx",
  scrollProgress: "../src/components/ScrollProgress.tsx",
};
const sources = Object.fromEntries(
  Object.entries(FILES).map(([name, path]) => [
    name,
    readFileSync(new URL(path, import.meta.url), "utf8"),
  ]),
);

// 6/8-digit hex only: 3-digit matches in these files are issue refs
// in comments, not colours.
const HEX = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})\b/g;
const RGBA = /\brgba?\(/g;
const PALETTE =
  /(?:hover:|focus:|focus-visible:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke|shadow|outline|decoration|caret|accent|from|via|to)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?\b/g;

test("brand palette files have zero hardcoded hex/rgba/palette classes", () => {
  for (const [name, source] of Object.entries(sources)) {
    assert.deepEqual(source.match(HEX) ?? [], [], `${name} hex`);
    assert.deepEqual(source.match(RGBA) ?? [], [], `${name} rgba`);
    assert.deepEqual(source.match(PALETTE) ?? [], [], `${name} palette`);
  }
});

test("brand palette colours go through --fs-* tokens", () => {
  assert.ok(
    sources.faqList.includes("text-[var(--fs-brand-text)]"),
    "faqList brand text",
  );
  // #1530 (Taha «شيل الاخضر الي حوالين الايكون»): the menu button's
  // permanent green accent ring is gone; it uses the quiet border
  // token like the bell/theme circles.
  assert.ok(
    sources.headerNav.includes("border-[var(--fs-border)]"),
    "headerNav quiet border token",
  );
  assert.ok(
    !sources.headerNav.includes("ring-[var(--fs-accent-text)]"),
    "headerNav no green accent ring",
  );
  assert.ok(
    sources.pullToRefresh.includes("text-[var(--fs-brand-text)]"),
    "pullToRefresh brand text",
  );
  assert.ok(
    sources.scrollProgress.includes(
      "from-[var(--fs-brand)] to-[var(--fs-accent)]",
    ),
    "scrollProgress brand gradient",
  );
});

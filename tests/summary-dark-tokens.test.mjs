// Regression coverage for issue #1251: the trip summary / cash-settlement
// screen must not paint hardcoded light palette classes (white cards
// flashing in dark mode at the moment the student settles cash). Every
// surface/text/border/state colour comes from the --fs-* design tokens
// (Design Tokens v3.0 overrides in globals.css), so the screen follows
// the app theme in both dark and light.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const summary = readFileSync(
  new URL("../src/app/trips/[id]/summary/ClientPage.tsx", import.meta.url),
  "utf8",
);

// Tailwind palette utilities (bg-white, text-slate-500, bg-rose-50, ...)
// in any variant. Token arbitrary values like bg-[var(--fs-surface-1)]
// and semantic utilities like fs-card do not match.
const PALETTE_CLASS =
  /(?:hover:|focus:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?/g;

test("summary screen has zero hardcoded light palette classes", () => {
  assert.deepEqual(summary.match(PALETTE_CLASS) ?? [], []);
});

test("summary cards and page background use theme tokens", () => {
  assert.match(summary, /const CARD = "fs-card p-5 sm:p-6";/);
  assert.match(summary, /min-h-screen bg-\[var\(--fs-bg\)\]/);
  assert.match(summary, /bg-\[var\(--fs-surface-1\)\]/);
  assert.match(summary, /bg-\[var\(--fs-surface-2\)\]/);
  assert.match(summary, /text-\[var\(--fs-text\)\]/);
  assert.match(summary, /text-\[var\(--fs-text-muted\)\]/);
  assert.match(summary, /border-\[var\(--fs-border-subtle\)\]/);
  assert.match(summary, /border-\[var\(--fs-border-strong\)\]/);
});

test("alert/warning/info/success states keep meaning via token tints", () => {
  // Danger alerts (load error / feedback).
  assert.match(
    summary,
    /bg-\[var\(--fs-c-danger-bg\)\][^"]*text-\[var\(--fs-danger\)\]/,
  );
  // Warning / dispute panels.
  assert.match(
    summary,
    /border-\[var\(--fs-amber-border\)\] bg-\[var\(--fs-amber-bg\)\]/,
  );
  assert.match(summary, /text-\[var\(--fs-amber-text\)\]/);
  // Settled / waived success states.
  assert.match(
    summary,
    /bg-\[var\(--fs-success-bg\)\][^"]*text-\[var\(--fs-success-text\)\]/,
  );
  // Payer-sent info state (no info-bg token: surface-2 + info text).
  assert.match(
    summary,
    /bg-\[var\(--fs-surface-2\)\][^"]*text-\[var\(--fs-info\)\]/,
  );
});

test("primary money actions use brand tokens, money is tabular-nums", () => {
  assert.match(
    summary,
    /bg-\[var\(--fs-brand\)\][^"]*text-\[var\(--fs-on-brand\)\]/,
  );
  assert.match(summary, /tabular-nums[^>]*>\{money\(myShare\)\}/);
  assert.match(summary, /tabular-nums[^>]*>\{money\(share\)\}/);
  assert.match(
    summary,
    /tabular-nums[^>]*>\{money\(settlement\.gross_amount_egp\)\}/,
  );
});

test("tap targets stay at least 44px", () => {
  const targets = summary.match(/min-h-\[44px\]/g) ?? [];
  assert.ok(targets.length >= 10, `expected >=10 44px targets, got ${targets.length}`);
});

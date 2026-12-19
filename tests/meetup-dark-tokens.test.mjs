// Regression coverage for issue #1252: the meetup / PIN-boarding screen
// must not hardcode a light green theme (bg-[#f5f7f3], white cards,
// emerald/slate/amber palette classes, hex button colours) that breaks
// the dark flow at boarding — the highest-stress moment of the trip.
// Every surface/text/border/state colour comes from the --fs-* design
// tokens, and the PIN stepper hierarchy (ring + step badge per state)
// stays intact.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const meetup = readFileSync(
  new URL("../src/app/trips/[id]/meetup/ClientPage.tsx", import.meta.url),
  "utf8",
);

const PALETTE_CLASS =
  /(?:hover:|focus:|active:|disabled:|placeholder:)?(?:bg|text|border|divide|ring|fill|stroke)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?(?:\/\d+)?/g;
const HEX_CLASS = /(?:bg|text|border|ring)-\[#[0-9a-fA-F]{3,8}\]/g;

test("meetup screen has zero hardcoded palette or hex colour classes", () => {
  assert.deepEqual(meetup.match(PALETTE_CLASS) ?? [], []);
  assert.deepEqual(meetup.match(HEX_CLASS) ?? [], []);
});

test("meetup page and cards use theme tokens", () => {
  assert.match(meetup, /min-h-screen bg-\[var\(--fs-bg\)\]/);
  assert.match(meetup, /bg-\[var\(--fs-surface-1\)\]/);
  assert.match(meetup, /bg-\[var\(--fs-surface-2\)\]/);
  assert.match(meetup, /text-\[var\(--fs-text-muted\)\]/);
});

test("PIN stepper hierarchy keeps token rings and step badges", () => {
  // Arrival card: teal ring once arrived/boarded, brand ring before.
  assert.match(
    meetup,
    /hasArrived \|\| hasBoarded \? "ring-2 ring-\[var\(--fs-teal\)\]" : "ring-2 ring-\[var\(--fs-brand\)\]"/,
  );
  // Boarding card: teal ring boarded, brand ring arrived, muted waiting.
  assert.match(meetup, /hasBoarded \? "bg-\[var\(--fs-surface-1\)\] ring-2 ring-\[var\(--fs-teal\)\]"/);
  assert.match(meetup, /hasArrived \? "bg-\[var\(--fs-surface-1\)\] ring-2 ring-\[var\(--fs-brand\)\]"/);
  assert.match(meetup, /bg-\[var\(--fs-surface-2\)\] opacity-70 ring-1 ring-\[var\(--fs-border-subtle\)\]/);
  // Step badges: success tint when done, brand when current, muted waiting.
  assert.match(meetup, /bg-\[var\(--fs-success-bg\)\] text-\[var\(--fs-success-text\)\]/);
  assert.match(meetup, /bg-\[var\(--fs-brand\)\] text-\[var\(--fs-on-brand\)\]/);
  assert.match(meetup, /bg-\[var\(--fs-surface-3\)\] text-\[var\(--fs-text-muted\)\]/);
});

test("status chips and alerts keep meaning via token tints", () => {
  // Expired trip chip is warning, live status chip is success.
  assert.match(
    meetup,
    /tripExpired \? "bg-\[var\(--fs-amber-bg\)\] text-\[var\(--fs-amber-text\)\]" : "bg-\[var\(--fs-success-bg\)\] text-\[var\(--fs-success-text\)\]"/,
  );
  assert.match(
    meetup,
    /border-\[var\(--fs-amber-border\)\] bg-\[var\(--fs-amber-bg\)\]/,
  );
  assert.match(
    meetup,
    /border-\[var\(--fs-danger\)\] bg-\[var\(--fs-c-danger-bg\)\][^"]*text-\[var\(--fs-danger\)\]/,
  );
});

test("PIN input is tokenized with tabular numbers", () => {
  assert.match(
    meetup,
    /border-\[var\(--fs-border-strong\)\] bg-\[var\(--fs-input-bg\)\][^"]*tabular-nums[^"]*text-\[var\(--fs-text\)\][^"]*placeholder:text-\[var\(--fs-text-muted\)\][^"]*focus:border-\[var\(--fs-brand\)\]/,
  );
});

const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

test("meetup hero keeps dark-panel hierarchy via hero-dark tokens", () => {
  // Hero is a deep-green panel in BOTH themes, not a plain fs-card:
  // flattening it drops visual hierarchy on the PIN-boarding screen.
  assert.match(
    meetup,
    /overflow-hidden rounded-3xl bg-\[var\(--fs-hero-dark\)\] text-\[var\(--fs-on-hero\)\]/,
  );
  assert.doesNotMatch(meetup, /fs-card overflow-hidden/);
  // Every hero child uses on-hero tokens (fs-text/fs-text-muted would
  // be dark-on-dark in light theme).
  assert.match(meetup, /bg-\[var\(--fs-hero-dark-soft\)\][^"]*text-\[var\(--fs-on-hero\)\]/);
  assert.match(meetup, /text-\[var\(--fs-on-hero-muted\)\]/);
  assert.match(meetup, /bg-\[var\(--fs-hero-dark-strip\)\][^"]*text-\[var\(--fs-on-hero-muted\)\]/);
  assert.match(meetup, /hover:bg-\[var\(--fs-hero-dark-soft-hover\)\]/);
});

test("hero-dark tokens are defined for both themes", () => {
  for (const token of [
    "--fs-hero-dark:",
    "--fs-on-hero:",
    "--fs-on-hero-muted:",
    "--fs-hero-dark-soft:",
    "--fs-hero-dark-soft-hover:",
    "--fs-hero-dark-strip:",
  ]) {
    // Once in the dark :root block, once in the light block.
    assert.equal(globals.split(token).length - 1, 2, token);
  }
  // Light keeps the original hardcoded deep green.
  assert.match(globals, /--fs-hero-dark: #173F38/);
});

// Issue #998: /commute/new seat and wait selectors must be compact
// iOS-style segmented controls (single track, grid columns), not
// full-width stacked / separate pill chips pushing the CTA off-screen.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/commute/new/page.tsx", import.meta.url),
  "utf8",
);

test("seats selector is a 3-column segmented track", () => {
  assert.match(
    page,
    /fs-segmented grid-cols-3[^"]*" role="group" aria-labelledby="seats-label"/,
  );
});

test("wait selector is a 5-column segmented track", () => {
  assert.match(
    page,
    /fs-segmented grid-cols-5[^"]*" role="group" aria-labelledby="wait-label"/,
  );
});

test("segmented buttons are compact and keep pressed state", () => {
  const buttons = page.match(/fs-segmented-btn tap !min-h-\[40px\]/g) ?? [];
  assert.equal(buttons.length, 2);
  assert.match(page, /aria-pressed=\{seatsNeeded === option\.value\}/);
  assert.match(page, /aria-pressed=\{maxWaitMinutes === minutes\}/);
});

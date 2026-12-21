// Issue #1576: touching the bottom bar and scrolling moved the whole
// page, hid the bar and opened a huge black gap. The shell must stay
// pinned (fixed inset-0, h-dvh), header + bottom bar must not start a
// scroll gesture (touch-none; taps still work), html/body must not
// rubber-band (overscroll-behavior: none), and only #app-scroll
// between header and bar scrolls (overscroll-contain).
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const layout = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
const bottomNav = readFileSync(new URL("../src/components/BottomNav.tsx", import.meta.url), "utf8");
const globals = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

test("shell is pinned fixed and only the middle scroller scrolls", () => {
  assert.match(layout, /fixed inset-0 mx-auto flex h-dvh w-full max-w-\[430px\] flex-col overflow-hidden/);
  assert.match(layout, /id="app-scroll"/);
  assert.match(layout, /min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain/);
});

test("header and bottom bar cannot start a scroll gesture", () => {
  assert.match(layout, /<header className="z-40 shrink-0 touch-none select-none/);
  assert.match(bottomNav, /shrink-0 touch-none select-none border-t/);
  // Suspense fallback placeholder bar matches, so no gesture window pre-hydration.
  assert.match(layout, /shrink-0 touch-none select-none border-t border-\[var\(--fs-border\)\] bg-\[var\(--fs-nav\)\] md:hidden/);
});

test("document never rubber-bands behind the shell", () => {
  assert.match(globals, /html,\s*body \{[^}]*overflow: hidden;[^}]*overscroll-behavior: none;/);
});

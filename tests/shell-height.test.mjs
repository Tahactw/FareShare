// Regression coverage for issue #1392: page roots inside the app shell
// must size to the shell, not the viewport. The shell (src/app/layout.tsx)
// is an h-dvh flex column (#1573: dvh, not svh — svh is the smallest viewport, so when browser chrome hides the shell was shorter than the screen and a black void sat under BottomNav) — header, then #app-scroll (min-h-0 flex-1
// overflow-y-auto pb-28), then BottomNav in normal flow. A root with
// min-h-screen / min-h-[100dvh] is taller than the visible scroll area,
// so short screens scroll phantom space. min-h-full is exact: the root
// fills #app-scroll's content box, and content box + pb-28 clearance
// equals the visible scroller height, so short screens do not scroll
// and long screens keep the same bottom clearance. Every page/loading
// root is a direct child of #app-scroll (Suspense adds no DOM node), so
// the percentage resolves against that definite height.
// Census at main 8669cb4: 21 min-h-screen roots + 5 min-h-[100dvh] /
// min-h-[calc(100dvh-56px)] roots, all in-shell, all now min-h-full.
// The only truly full-viewport surface is global-error.tsx, which
// replaces the root layout and keeps min-height:100svh. Partial-height
// centering (min-h-[60svh]/[70svh]) and sheet caps (max-h-[85dvh]) are
// not full-viewport roots and are untouched.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const srcRoot = fileURLToPath(new URL("../src", import.meta.url));

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(entry.name) ? [path] : [];
  });
}

test("no in-shell source sizes a root to the viewport height", () => {
  const offenders = [];
  for (const file of sourceFiles(srcRoot)) {
    const text = readFileSync(file, "utf8");
    // h-screen/min-h-screen (=100vh) and any 100vh/100dvh sizing.
    if (/\b(?:min-)?h-screen\b|100[ds]?vh/.test(text.replaceAll("100svh", "").replaceAll("100dvh - 3.5rem", "").replaceAll("(100dvh - header", "").replaceAll("100dvh shell", ""))) {
      offenders.push(file.slice(srcRoot.length + 1));
    }
  }
  assert.deepEqual(offenders, []);
});

test("global-error stays the one full-viewport surface", () => {
  const globalError = readFileSync(join(srcRoot, "app/global-error.tsx"), "utf8");
  assert.match(globalError, /min-height:100svh/);
});

test("shell chain propagates height and keeps BottomNav clearance", () => {
  const layout = readFileSync(join(srcRoot, "app/layout.tsx"), "utf8");
  assert.match(layout, /fixed inset-0 mx-auto flex h-full w-full max-w-\[430px\] flex-col overflow-hidden overscroll-none/);
  assert.match(layout, /id="app-scroll"/);
  assert.match(layout, /min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pb-6/);
});

test("document cannot scroll: body pinned, nav drag-proof (#1576)", () => {
  const css = readFileSync(join(srcRoot, "app/globals.css"), "utf8");
  assert.match(css, /overscroll-behavior: none;/);
  assert.match(css, /body \{\s+position: fixed;\s+inset: 0;/);
  const nav = readFileSync(join(srcRoot, "components/BottomNav.tsx"), "utf8");
  assert.match(nav, /shrink-0 touch-none overscroll-none/);
});

test("converted roots use min-h-full", () => {
  const roots = [
    "app/admin/verifications/page.tsx",
    "app/commute/new/loading.tsx",
    "app/commute/new/page.tsx",
    "app/driver/earnings/page.tsx",
    "app/driver/subscription/loading.tsx",
    "app/driver/subscription/page.tsx",
    "app/driver/vehicles/loading.tsx",
    "app/driver/vehicles/page.tsx",
    "app/matches/loading.tsx",
    "app/matches/page.tsx",
    "app/onboarding/page.tsx",
    "app/profile/loading.tsx",
    "app/profile/page.tsx",
    "app/safety/page.tsx",
    "app/trips/[id]/meetup/ClientPage.tsx",
    "app/trips/[id]/meetup/loading.tsx",
    "app/trips/[id]/summary/ClientPage.tsx",
    "app/trips/[id]/summary/loading.tsx",
    "app/trips/mine/loading.tsx",
    "app/trips/mine/page.tsx",
    "app/trips/track/loading.tsx",
    "app/trips/track/page.tsx",
  ];
  for (const root of roots) {
    assert.match(readFileSync(join(srcRoot, root), "utf8"), /\bmin-h-full\b/, root);
  }
});

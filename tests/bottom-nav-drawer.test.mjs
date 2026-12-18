// Issue #992: BottomNav drawer must never stay trapped inert on resize.
// The menu sheet is md:hidden; if it is open when the viewport crosses
// to >=768px (rotation, foldable, split-screen) or the shell hides
// (guest/auth/onboarding), menuOpen must flip false so useDialogA11y
// cleanup removes the inert background and keydown trap. The fix is
// already on main; this contract locks it against regression.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bottomNav = readFileSync(
  new URL("../src/components/BottomNav.tsx", import.meta.url),
  "utf8",
);
const dialogA11y = readFileSync(
  new URL("../src/lib/useDialogA11y.ts", import.meta.url),
  "utf8",
);

test("drawer closes when viewport crosses to >=768px", () => {
  assert.match(bottomNav, /matchMedia\("\(min-width: 768px\)"\)/);
  assert.match(
    bottomNav,
    /if \(media\.matches\) \{\s*setMenuOpen\(false\);/,
  );
  assert.match(
    bottomNav,
    /if \(event\.matches\) setMenuOpen\(false\);/,
  );
  assert.match(
    bottomNav,
    /media\.addEventListener\("change", onChange\)/,
  );
  assert.match(
    bottomNav,
    /media\.removeEventListener\("change", onChange\)/,
  );
});

test("drawer closes when the shell hides or route changes", () => {
  assert.match(
    bottomNav,
    /if \(shellHidden && menuOpen\) setMenuOpen\(false\);/,
  );
  assert.match(bottomNav, /setMenuOpen\(false\);\s*\}, \[pathname\]\)/);
});

test("dialog is md:hidden, so a stale open state would trap inert", () => {
  assert.match(bottomNav, /id="bottom-menu-sheet"/);
  assert.match(bottomNav, /fixed inset-0 z-\[70\] md:hidden/);
  assert.match(bottomNav, /useDialogA11y<HTMLDivElement>\(menuOpen/);
});

test("dialog cleanup restores inert and removes the keydown trap", () => {
  assert.match(dialogA11y, /restoreInert\(\);/);
  assert.match(
    dialogA11y,
    /document\.removeEventListener\("keydown", handleKeyDown, true\)/,
  );
  assert.match(dialogA11y, /sibling\.removeAttribute\("inert"\)/);
});

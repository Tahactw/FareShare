// Issue #992 originally locked the menu drawer against inert traps.
// Issue #1472 removed the drawer entirely (3-tab bar, menu links in
// حسابي), so the trap class is gone with it; this contract locks the
// drawer out and keeps the dialog cleanup guarantees.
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

test("no menu drawer in the bottom nav anymore", () => {
  assert.doesNotMatch(bottomNav, /bottom-menu-sheet/);
  assert.doesNotMatch(bottomNav, /menuOpen/);
  assert.doesNotMatch(bottomNav, /useDialogA11y/);
});

test("dialog cleanup restores inert and removes the keydown trap", () => {
  assert.match(dialogA11y, /restoreInert\(\);/);
  assert.match(
    dialogA11y,
    /document\.removeEventListener\("keydown", handleKeyDown, true\)/,
  );
  assert.match(dialogA11y, /sibling\.removeAttribute\("inert"\)/);
});

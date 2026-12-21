// Issue #992 originally locked the menu drawer against inert traps.
// Issue #1472: drawer left the bottom bar (3 tabs) and moved to the
// top avatar button (Taha clarification); this contract locks the
// sheet to the avatar and keeps dialog cleanup guarantees.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bottomNav = readFileSync(
  new URL("../src/components/BottomNav.tsx", import.meta.url),
  "utf8",
);
const headerNav = readFileSync(
  new URL("../src/components/HeaderNav.tsx", import.meta.url),
  "utf8",
);
const dialogA11y = readFileSync(
  new URL("../src/lib/useDialogA11y.ts", import.meta.url),
  "utf8",
);

test("no menu drawer in the bottom nav; sheet opens from avatar", () => {
  assert.doesNotMatch(bottomNav, /bottom-menu-sheet/);
  assert.doesNotMatch(bottomNav, /menuOpen/);
  assert.match(headerNav, /id="avatar-menu-sheet"/);
  assert.match(headerNav, /aria-label=\{\s*profile\?\.full_name/);
  assert.match(
    headerNav,
    /useDialogA11y<HTMLDivElement>\(\s*menuOpen && !shellHidden/,
  );
  assert.match(headerNav, /menuPathname !== pathname/);
});

test("dialog cleanup restores inert and removes the keydown trap", () => {
  assert.match(dialogA11y, /restoreInert\(\);/);
  assert.match(
    dialogA11y,
    /document\.removeEventListener\("keydown", handleKeyDown, true\)/,
  );
  assert.match(dialogA11y, /sibling\.removeAttribute\("inert"\)/);
});

test("avatar menu cannot orphan dialog inert/trap on sign-out", () => {
  // Cross-tab sign-out / account switch: HeaderAvatar early-returns
  // null while menuOpen stayed true and the component never unmounts,
  // so useDialogA11y's effect cleanup (restoreInert + trap removal)
  // never ran and the whole app stayed inert. The hook's open flag
  // must be gated on the same visibility condition as the early
  // return, and menuOpen itself must reset on identity change and
  // whenever the shell hides (no cross-account reopen).
  assert.match(
    headerNav,
    /useDialogA11y<HTMLDivElement>\(\s*menuOpen && !shellHidden/,
  );
  assert.match(headerNav, /if \(shellHidden\) return null;/);
  assert.match(headerNav, /menuIdentity !== menuUserId/);
  assert.match(headerNav, /if \(shellHidden && menuOpen\) setMenuOpen\(false\);/);
  assert.doesNotMatch(headerNav, /useDialogA11y<HTMLDivElement>\(menuOpen,/);
});

test("drawer portals to body above the bottom nav (#1552)", () => {
  // Taha 2026-12-21: bottom nav rode over the drawer, cutting its
  // content, with «تسجيل الخروج» below the nav. The menu button
  // lives in the header (z-40 stacking context), so the fixed
  // drawer painted under the nav (z-50) regardless of its own
  // z-index. It must portal to body (like the notifications sheet)
  // with an inline zIndex (a page left open across a deploy keeps
  // the old CSS chunk, where a new arbitrary z class is absent).
  assert.match(headerNav, /createPortal\(/);
  assert.match(headerNav, /document\.body/);
  assert.match(headerNav, /style=\{\{ zIndex: 70 \}\}/);
  assert.doesNotMatch(headerNav, /z-\[70\]/);
});

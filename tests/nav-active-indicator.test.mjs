// Issue #1521 (Taha 2026-12-21): «لما بكون هنا في الهوم مفيش
// اندكيتور ليه؟ وفوق بدل الاسم خليها ايكون انها هتفتح قائمة».
// Root cause: trailingSlash:true makes usePathname() return "/home/";
// the old exact match failed and /home was excluded from the prefix
// branch, so الرئيسية was never active. Plus the header button showed
// the name initial (read as avatar) instead of a menu icon.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isNavActive } from "../src/lib/nav-active.ts";

const bottomNav = readFileSync(
  new URL("../src/components/BottomNav.tsx", import.meta.url),
  "utf8",
);
const headerNav = readFileSync(
  new URL("../src/components/HeaderNav.tsx", import.meta.url),
  "utf8",
);

test("home tab is active on /home and /home/ (trailingSlash)", () => {
  assert.equal(isNavActive("/home", "/home"), true);
  assert.equal(isNavActive("/home/", "/home"), true);
});

test("each tab active on its page, sub-routes keep section lit", () => {
  assert.equal(isNavActive("/trips/mine/", "/trips/mine"), true);
  assert.equal(isNavActive("/profile/", "/profile"), true);
  assert.equal(isNavActive("/profile/edit/", "/profile"), true);
  assert.equal(isNavActive("/driver/vehicles/", "/driver/vehicles"), true);
});

test("no tab lights up on other pages", () => {
  for (const href of ["/home", "/trips/mine", "/profile"]) {
    assert.equal(isNavActive("/matches/", href), false);
    assert.equal(isNavActive("/safety/", href), false);
    assert.equal(isNavActive("/", href), false);
    assert.equal(isNavActive(null, href), false);
  }
  assert.equal(isNavActive("/home/", "/profile"), false);
  assert.equal(isNavActive("/profile/", "/home"), false);
  // /home sub-paths are not the home tab; query hrefs never mark.
  assert.equal(isNavActive("/home/anything/", "/home"), false);
  assert.equal(isNavActive("/home/", "/home?browse=1"), false);
  assert.equal(isNavActive("/auth/", "/auth?mode=signin"), false);
});

test("all nav surfaces share isNavActive (no inline exact-match left)", () => {
  assert.match(bottomNav, /isNavActive\(pathname, href\)/);
  assert.ok((headerNav.match(/isNavActive\(pathname,/g) ?? []).length >= 2);
  assert.doesNotMatch(bottomNav, /pathname === href/);
  assert.doesNotMatch(headerNav, /pathname === hrefPath/);
});

test("header button is a Menu icon, not the name initial", () => {
  assert.match(headerNav, /<Menu className="h-5 w-5" strokeWidth=\{2\.25\}/);
  // #1543: nameInitial lives only in the drawer profile card,
  // never in the header button itself.
  assert.equal(headerNav.match(/nameInitial\(/g)?.length, 1);
  assert.doesNotMatch(headerNav, /\{initial\}/);
  // Same button/sheet/aria-label contract as before.
  assert.match(headerNav, /aria-haspopup="dialog"/);
  assert.match(headerNav, /افتح القائمة/);
  assert.match(headerNav, /id="avatar-menu-sheet"/);
});

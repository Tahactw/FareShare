// Issue #1441: bottom nav redesign (Gemini ruling + Taha mockup
// 2026-12-20). Five RTL items with a raised orange «إنشاء رحلة» (+)
// centre replacing the FareShare-logo «القائمة» medallion; القائمة is
// a plain grid-icon tab that still opens the menu sheet.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bottomNav = readFileSync(
  new URL("../src/components/BottomNav.tsx", import.meta.url),
  "utf8",
);

test("five-item grid in RTL order with create centre", () => {
  assert.match(bottomNav, /grid-cols-5/);
  const grid = bottomNav.indexOf("grid-cols-5");
  const home = bottomNav.indexOf('label: "الرئيسية"', grid);
  const mine = bottomNav.indexOf('label: "رحلاتي"', grid);
  const create = bottomNav.indexOf('aria-label="إنشاء رحلة"');
  const menu = bottomNav.indexOf('aria-label="افتح القائمة الرئيسية"');
  const profile = bottomNav.indexOf("renderSideItem(profileItem)");
  assert.ok(home > -1 && home < mine && mine < create);
  assert.ok(create < menu && menu < profile);
});

test("centre is a raised orange plus linking to create flow", () => {
  assert.match(bottomNav, /-translate-y-3\.5/);
  assert.match(bottomNav, /rounded-full/);
  assert.match(bottomNav, /var\(--fs-brand-grad\)/);
  assert.match(
    bottomNav,
    /href=\{isDriver \? "\/commute\/new\?mode=drive" : "\/commute\/new"\}/,
  );
});

test("logo medallion tab is gone, menu uses grid icon", () => {
  assert.doesNotMatch(bottomNav, /MainButton/);
  assert.match(bottomNav, /LayoutGrid/);
  assert.match(bottomNav, /setMenuOpen\(true\)/);
});

test("active tab is filled with pill, labels never wrap", () => {
  assert.match(bottomNav, /fill=\{active \? "currentColor" : "none"\}/);
  assert.match(bottomNav, /layoutId="bottomNavPill"/);
  assert.match(bottomNav, /whitespace-nowrap/);
  assert.match(bottomNav, /h-6 w-6/);
});

test("translucent blur bar with safe-area height", () => {
  assert.match(bottomNav, /backdrop-blur-xl/);
  assert.match(bottomNav, /env\(safe-area-inset-bottom\)/);
  assert.match(bottomNav, /useReducedMotion/);
});

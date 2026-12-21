// Issue #1472: bottom nav v3 (Taha 2026-12-20). ONLY three tabs
// with a clear selected indicator. #1530 (Taha 2026-12-21 «خلي
// الرئيسية في النص», Gemini flash-lite): right to left
// رحلاتي | الرئيسية | حسابي.
// القائمة and إنشاء رحلة left the bar; menu links live in حسابي
// (push + install moved there per Gemini ruling).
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
const profile = readFileSync(
  new URL("../src/app/profile/page.tsx", import.meta.url),
  "utf8",
);

test("three-tab grid in RTL order, no menu/create tabs", () => {
  assert.match(bottomNav, /grid-cols-3/);
  assert.doesNotMatch(bottomNav, /grid-cols-5/);
  const home = bottomNav.indexOf('label: "الرئيسية"');
  const mine = bottomNav.indexOf('label: "رحلاتي"');
  const account = bottomNav.indexOf('label: "حسابي"');
  assert.ok(mine > -1 && mine < home && home < account);
  assert.doesNotMatch(bottomNav, /القائمة/);
  assert.doesNotMatch(bottomNav, /إنشاء رحلة/);
  assert.doesNotMatch(bottomNav, /bottom-menu-sheet/);
});

test("selected tab has capsule indicator, filled icon, brand colour", () => {
  assert.match(bottomNav, /layoutId="bottomNavIndicator"/);
  assert.match(bottomNav, /h-1 w-8 rounded-full bg-\[var\(--fs-brand\)\]/);
  assert.match(bottomNav, /fill=\{active \? "currentColor" : "none"\}/);
  assert.match(bottomNav, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(bottomNav, /whitespace-nowrap/);
});

test("menu links not lost: push + install live in account page", () => {
  assert.match(profile, /<PushMenuItem \/>/);
  assert.match(profile, /<InstallMenuItem \/>/);
  const push = profile.indexOf("<PushMenuItem />");
  const logout = profile.indexOf("onClick={logout}");
  assert.ok(push > -1 && push < logout);
});

test("translucent blur bar with safe-area height", () => {
  assert.match(bottomNav, /backdrop-blur-xl/);
  assert.match(bottomNav, /env\(safe-area-inset-bottom\)/);
  assert.match(bottomNav, /useReducedMotion/);
});

test("avatar opens menu sheet, account tab stays (no duplication)", () => {
  assert.match(headerNav, /افتح القائمة/);
  assert.match(headerNav, /id="avatar-menu-sheet"/);
  assert.doesNotMatch(headerNav, /href="\/profile"\s*\n\s*aria-current/);
  assert.match(bottomNav, /label: "حسابي"/);
});

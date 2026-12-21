// Issue #1543 (Taha-approved Gemini design 2026-12-21): home +
// side drawer. Header menu right / logo centre / bell left on
// mobile, theme inside the drawer; drawer = profile card, driver
// section, safety/legal, theme, sign-out; home = route pill,
// gender-aware greeting, active-group ticket with seats + time,
// stacked find/create actions, driver strip back for riders.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const layout = read("src/app/layout.tsx");
const headerNav = read("src/components/HeaderNav.tsx");
const home = read("src/app/home/HomeClient.tsx");
const signOut = read("src/lib/sign-out.ts");

test("mobile header: menu start, logo centre, bell end, theme in drawer", () => {
  const menu = layout.indexOf("<HeaderAvatar />");
  const logo = layout.indexOf('aria-label="فير شير - الصفحة الأولى"');
  const bell = layout.indexOf("<NotificationsBell />");
  assert.ok(menu > -1 && menu < logo && logo < bell);
  assert.match(layout, /hidden md:inline-flex/);
  assert.match(headerNav, /<ThemeMenuItem \/>/);
});

test("drawer sections match the approved design", () => {
  for (const label of [
    "السائق",
    "سجّل عربيتك",
    "اشتراك السائق",
    "٢٠٠ ج/شهر",
    "٠٪ عمولة",
    "المساعدة والأمان",
    "الأمان والطوارئ",
    "١٢٢ / ١٢٣",
    "سياسة الخصوصية",
    "شروط الاستخدام",
    "تسجيل الخروج",
    "جامعة هليوبوليس",
  ]) {
    assert.ok(headerNav.includes(label), `drawer missing ${label}`);
  }
  // Side drawer, not the old bottom sheet.
  assert.match(headerNav, /inset-y-0 start-0/);
  assert.doesNotMatch(headerNav, /rounded-t-\[28px\]/);
  // Profile identity is real data, verified badge only when verified.
  assert.match(headerNav, /student_status === "verified"/);
  assert.match(headerNav, /nameInitial\(profile\?\.full_name/);
});

test("drawer sign-out purges like profile logout", () => {
  assert.match(headerNav, /signOutThisDevice/);
  for (const key of [
    "fareshare_user_id",
    "fareshare_campus_id",
    "fareshare_user_email",
    "fareshare_auth_redirect",
    "fareshare_preview_trip",
    "fareshare_preview_intent",
    "fareshare_preview",
    "fareshare_commute_draft",
    "fs-scroll-positions",
  ]) {
    assert.ok(signOut.includes(`removeItem("${key}")`), `purge ${key}`);
  }
  assert.match(signOut, /loadPush\(\).*releasePushSubscription\(\)/);
  assert.match(signOut, /loadBackend\(\).*getAuth\(\)\?\.signOut\(\)/);
});

test("home design: pill, greeting, ticket, stacked actions, strip", () => {
  assert.ok(home.includes("جامعة هليوبوليس ← البيت"));
  assert.match(home, /profile\?\.gender === "female" \? "مروّحة" : "مروّح"/);
  assert.ok(home.includes("رحلات طالعة دلوقتي"));
  assert.ok(home.includes("شوف زمايلك والسواقين الموثّقين اللي مروّحين على خطك"));
  assert.ok(home.includes("افتح جروب ٤ أماكن على خطك وزمايلك ينضموا ليك"));
  assert.ok(home.includes("عندك عربية؟ غطّي بنزينك"));
  assert.ok(home.includes("١٠٠٪ من الأجرة كاش ليك • اشتراك ٢٠٠ ج/شهر"));
  // Driver strip only for riders who can still register.
  assert.match(home, /role === "rider" \? \(/);
  // Active ticket carries real departure time + seat roster.
  assert.match(home, /departure_window_start/);
  assert.match(home, /formatDepartureTime\(activeGroup\.departureStart\)/);
  assert.ok(home.includes("الشات"));
  // Stacked actions, not the old two-tile grid.
  assert.doesNotMatch(home, /grid-cols-\[1\.3fr_1fr\]/);
});

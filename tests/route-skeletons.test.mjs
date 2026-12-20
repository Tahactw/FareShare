// Regression coverage for route-matched skeletons (#1128, #1254,
// #1391): /home, /matches, the trip lobby, /trips/mine, /profile,
// /driver/subscription, /commute/new, meetup, summary, track, and
// /driver/vehicles each ship a loading.tsx
// mirroring the real screen geometry, announced once to screen
// readers, with the decorative blocks hidden. Source-scan only:
// no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const ROUTES = [
  ["src/app/home/loading.tsx", /بنجهّز الصفحة الرئيسية/],
  ["src/app/matches/loading.tsx", /بنجهّز سونار الرحلات/],
  ["src/app/trips/[id]/lobby/loading.tsx", /بنجهّز لوبي الرحلة/],
  ["src/app/trips/mine/loading.tsx", /بنجهّز رحلاتك/],
  ["src/app/profile/loading.tsx", /بنجهّز حسابك/],
  ["src/app/driver/subscription/loading.tsx", /بنجهّز اشتراكك/],
  ["src/app/commute/new/loading.tsx", /بنجهّز مشوارك الجديد/],
  ["src/app/trips/[id]/meetup/loading.tsx", /بنجهّز نقطة التجمع/],
  ["src/app/trips/[id]/summary/loading.tsx", /بنجهّز ملخص المشوار/],
  ["src/app/trips/track/loading.tsx", /بنجهّز متابعة الرحلة/],
  ["src/app/driver/vehicles/loading.tsx", /بنجهّز بيانات عربيتك/],
];

for (const [path, label] of ROUTES) {
  test(`${path} is an announced, aria-hidden skeleton`, () => {
    const src = read(path);
    assert.match(src, /role="status"/);
    assert.match(src, /aria-live="polite"/);
    assert.match(src, label);
    assert.match(src, /aria-hidden="true"/);
    assert.match(src, /fs-skeleton/);
    // No interactive duplicates in a loading fallback.
    assert.doesNotMatch(src, /<button|<input|<Link|<a\s/);
  });
}

test("home skeleton mirrors HomeClient geometry", () => {
  const src = read("src/app/home/loading.tsx");
  assert.match(src, /max-w-\[560px\]/);
  assert.match(src, /grid-cols-\[1\.3fr_1fr\]/);
  assert.match(src, /rounded-\[20px\]/);
});

test("matches skeleton holds the exact sonar box and dock", () => {
  const src = read("src/app/matches/loading.tsx");
  assert.match(src, /min-h-\[450px\]/);
  assert.match(src, /rounded-\[24px\]/);
  assert.match(src, /w-\[min\(340px,94%\)\]/);
  assert.match(src, /h-\[54px\]/);
});

test("lobby skeleton mirrors header, roster, and chat input", () => {
  const src = read("src/app/trips/[id]/lobby/loading.tsx");
  assert.match(src, /max-w-\[560px\]/);
  assert.match(src, /rounded-\[20px\]/);
  assert.match(src, /h-11 min-w-0 flex-1/);
});

test("trips/mine skeleton mirrors header, filter, and trip cards", () => {
  const src = read("src/app/trips/mine/loading.tsx");
  assert.match(src, /max-w-\[430px\] space-y-6 px-4 pb-28 pt-6/);
  assert.match(src, /h-\[52px\]/);
  assert.match(src, /h-48 w-full !rounded-\[20px\]/);
});

test("profile skeleton mirrors identity card and settings rows", () => {
  const src = read("src/app/profile/loading.tsx");
  assert.match(src, /max-w-\[430px\] px-5 pb-28 pt-6/);
  assert.match(src, /h-\[68px\] w-\[68px\]/);
  assert.match(src, /min-h-\[56px\]/);
});

test("subscription skeleton mirrors plan card, price, and CTA", () => {
  const src = read("src/app/driver/subscription/loading.tsx");
  assert.match(src, /max-w-\[430px\] flex-col gap-2\.5 px-4 pb-28 pt-2/);
  assert.match(src, /h-8 w-24/);
  assert.match(src, /h-\[52px\]/);
});

test("commute/new skeleton mirrors header, segmented control, and form", () => {
  const src = read("src/app/commute/new/loading.tsx");
  assert.match(src, /px-4 pb-28 pt-6/);
  assert.match(src, /max-w-\[430px\]/);
  assert.match(src, /grid-cols-2/);
  assert.match(src, /space-y-6/);
  assert.match(src, /h-\[52px\]/);
});

test("skeleton shimmer stays reduced-motion gated", () => {
  const css = read("src/app/globals.css");
  const shimmer = css.slice(css.indexOf(".fs-skeleton::after") - 200);
  assert.match(shimmer, /prefers-reduced-motion: no-preference/);
});

test("home Suspense boundary falls back to the route skeleton, not null (#1128)", () => {
  const src = read("src/app/home/page.tsx");
  assert.match(src, /import HomeLoading from "\.\/loading"/);
  assert.match(src, /<Suspense fallback=\{<HomeLoading \/>\}>/);
  assert.doesNotMatch(src, /fallback=\{null\}/);
});

test("meetup skeleton mirrors max-w-2xl hero and step cards (#1391)", () => {
  const src = read("src/app/trips/[id]/meetup/loading.tsx");
  assert.match(src, /px-4 py-6 sm:px-6/);
  assert.match(src, /mx-auto max-w-2xl/);
  assert.match(src, /rounded-3xl/);
  assert.match(src, /h-16 w-full !rounded-2xl/);
});

test("summary skeleton mirrors max-w-4xl cards (#1391)", () => {
  const src = read("src/app/trips/[id]/summary/loading.tsx");
  assert.match(src, /max-w-4xl space-y-5 px-4 py-6 sm:py-10/);
  assert.match(src, /fs-card p-5 sm:p-6/);
});

test("track skeleton mirrors max-w-[430px] two-card stack (#1391)", () => {
  const src = read("src/app/trips/track/loading.tsx");
  assert.match(src, /max-w-\[430px\] space-y-4 px-4 pb-28 pt-6/);
  assert.match(src, /fs-card rounded-\[20px\] p-5/);
  assert.match(src, /h-\[52px\]/);
});

test("vehicles skeleton mirrors header and h-36/h-44/h-28 stack (#1391)", () => {
  const src = read("src/app/driver/vehicles/loading.tsx");
  assert.match(src, /max-w-\[430px\] flex-col gap-6 px-4 pb-28 pt-6/);
  assert.match(src, /h-36 w-full !rounded-\[20px\]/);
  assert.match(src, /h-44 w-full !rounded-\[20px\]/);
  assert.match(src, /h-28 w-full !rounded-\[20px\]/);
});

test("internal first-load states hold the route skeleton shape (#1391)", () => {
  const meetup = read("src/app/trips/[id]/meetup/ClientPage.tsx");
  assert.doesNotMatch(meetup, /animate-spin/);
  assert.match(meetup, /aria-label="بنجهّز نقطة التجمع…"/);
  const summary = read("src/app/trips/[id]/summary/ClientPage.tsx");
  assert.match(summary, /aria-label="بنجهّز ملخص المشوار…"/);
  assert.doesNotMatch(summary, /max-w-3xl space-y-4 py-8/);
  const track = read("src/app/trips/track/page.tsx");
  assert.match(track, /aria-label="بنجهّز متابعة الرحلة…"/);
  assert.doesNotMatch(track, /fs-skeleton h-40/);
  const vehicles = read("src/app/driver/vehicles/page.tsx");
  assert.doesNotMatch(vehicles, /fs-skel /);
  assert.match(vehicles, /fs-skeleton h-36 w-full !rounded-\[20px\]/);
});

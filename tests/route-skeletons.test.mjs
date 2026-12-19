// Regression coverage for route-matched skeletons (#1128): /home,
// /matches, and the trip lobby each ship a loading.tsx mirroring the
// real screen geometry, announced once to screen readers, with the
// decorative blocks hidden. Source-scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const ROUTES = [
  ["src/app/home/loading.tsx", /بنجهّز الصفحة الرئيسية/],
  ["src/app/matches/loading.tsx", /بنجهّز سونار الرحلات/],
  ["src/app/trips/[id]/lobby/loading.tsx", /بنجهّز لوبي الرحلة/],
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

test("skeleton shimmer stays reduced-motion gated", () => {
  const css = read("src/app/globals.css");
  const shimmer = css.slice(css.indexOf(".fs-skeleton::after") - 200);
  assert.match(shimmer, /prefers-reduced-motion: no-preference/);
});

// Regression coverage for the branded global-error screen (#1129):
// a root-layout failure must show the Arabic FareShare recovery screen,
// never Next.js's default English page. Source-scan only: no DOM, no
// network (the forced-throw render is verified manually, not shipped).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(
  new URL("../src/app/global-error.tsx", import.meta.url),
  "utf8",
);

test("global-error is a self-contained client boundary with own html/body", () => {
  assert.match(src, /^"use client";/);
  assert.match(src, /<html lang="ar" dir="rtl"/);
  assert.match(src, /<body>/);
  // No app imports: providers/components/globals could be what threw.
  const imports = [...src.matchAll(/^import .* from "([^"]+)";/gm)].map(
    (m) => m[1],
  );
  assert.deepEqual(imports, ["react"]);
});

test("global-error copy is honest Egyptian Arabic with reload + home actions", () => {
  assert.match(src, /حصلت مشكلة/);
  assert.match(src, /التطبيق وقف فجأة ومقدرناش نكمّل الصفحة دي/);
  // Cash-only honesty: the app never holds the student's money (the
  // driver collects the fare in cash on drop-off), so the copy must
  // never reassure about a balance or money being safe with us.
  assert.doesNotMatch(src, /فلوسك|رحلتك وفلوسك/);
  assert.match(src, /window\.location\.reload\(\)/);
  assert.match(src, /<a\s+href="\/"[^>]*className="fs-ge-secondary"/s);
  // Plain anchor is deliberate (next/link depends on the crashed
  // layout); the lint rule is disabled for that line only.
  assert.match(src, /eslint-disable-next-line @next\/next\/no-html-link-for-pages/);
  // No framework English, no error internals/digest shown to students.
  assert.doesNotMatch(src, /Something went wrong|error\.message|error\.digest\}/);
});

test("global-error has alert semantics, heading focus, and safe theme read", () => {
  assert.match(src, /role="alert"/);
  assert.match(src, /tabIndex=\{-1\}/);
  assert.match(src, /headingRef\.current\?\.focus\(\)/);
  // Stored theme read is guarded; corrupt/absent storage cannot throw.
  assert.match(src, /localStorage\.getItem\("fareshare-theme"\)/);
  assert.match(src, /catch\(e\)\{document\.documentElement\.dataset\.theme="dark"/);
  // Token values match globals.css / lib/theme.ts.
  assert.match(src, /#12181A/);
  assert.match(src, /#1A2326/);
  assert.match(src, /#FF9605/);
  // Zero raw rgb()/rgba() in any .tsx (guard in
  // matches-loading-sonar-tokens.test.mjs); alpha brand goes
  // through color-mix like the rest of the app.
  assert.doesNotMatch(src, /\brgba?\(/);
  assert.match(src, /color-mix\(in srgb,#FF9605 75%,transparent\)/);
  assert.match(src, /border-radius:20px/);
});

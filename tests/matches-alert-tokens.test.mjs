// Regression coverage for issue #1264: /matches alert/banner surfaces
// must not hardcode light red/amber (or sky) palette classes that stay
// bright cream/red/blue panels on the dark sonar radar. Every alert
// surface/border/text colour comes from the --fs-danger-*, --fs-warning-*
// and --fs-info-* tokens, defined for BOTH themes in globals.css
// following the --fs-success-bg/-border/-text pattern.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const matches = readFileSync(
  new URL("../src/app/matches/page.tsx", import.meta.url),
  "utf8",
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

test("matches page has zero hardcoded red/amber/sky palette classes", () => {
  assert.deepEqual(
    matches.match(/(?:bg|text|border)-(?:red|amber|sky)-\d+/g) ?? [],
    [],
  );
});

test("danger/warning/info banners use token tints", () => {
  for (const family of ["danger", "warning", "info"]) {
    assert.match(matches, new RegExp(`border-\\[var\\(--fs-${family}-border\\)\\]`));
    assert.match(matches, new RegExp(`bg-\\[var\\(--fs-${family}-bg\\)\\]`));
    assert.match(matches, new RegExp(`text-\\[var\\(--fs-${family}-text\\)\\]`));
  }
  // All 8 filed spots plus the 2 sky banners + sky link from the audit.
  assert.equal(matches.match(/bg-\[var\(--fs-danger-bg\)\]/g)?.length, 5);
  assert.equal(matches.match(/bg-\[var\(--fs-warning-bg\)\]/g)?.length, 3);
  assert.equal(matches.match(/bg-\[var\(--fs-info-bg\)\]/g)?.length, 2);
});

test("alert/note roles are preserved", () => {
  assert.ok((matches.match(/role="alert"/g) ?? []).length >= 5);
  assert.match(matches, /role="note" className="[^"]*--fs-warning-bg/);
});

test("danger/warning/info tokens exist in both themes", () => {
  for (const family of ["danger", "warning", "info"]) {
    for (const part of ["bg", "border", "text"]) {
      const occurrences =
        globals.match(new RegExp(`--fs-${family}-${part}:`, "g")) ?? [];
      assert.equal(
        occurrences.length,
        2,
        `--fs-${family}-${part} must be defined in dark (:root) and light`,
      );
    }
  }
});

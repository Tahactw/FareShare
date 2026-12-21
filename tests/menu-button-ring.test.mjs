// Issue #1530 (Taha 2026-12-21): «شيل الاخضر الي حوالين الايكون» —
// the header menu button carried a permanent green accent ring
// (ring-2 ring-[var(--fs-accent-text)], #34D399 in dark) unlike the
// quiet bell/theme circles beside it. Gemini flash-lite ruling:
// quiet fs-border + surface like the siblings; keyboard focus keeps
// the global orange :focus-visible outline (never always-on).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const headerNav = readFileSync(
  new URL("../src/components/HeaderNav.tsx", import.meta.url),
  "utf8",
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

test("menu button has no permanent green ring", () => {
  assert.ok(!headerNav.includes("ring-[var(--fs-accent-text)]"));
  const button = headerNav.match(
    /aria-haspopup="dialog"[\s\S]*?className="([^"]+)"/,
  );
  assert.ok(button, "menu button className found");
  assert.ok(!/\bring-\d/.test(button[1]), "no always-on ring width");
  assert.ok(button[1].includes("border border-[var(--fs-border)]"));
  assert.ok(button[1].includes("bg-[var(--fs-surface)]"));
  assert.ok(button[1].includes("h-11 w-11"));
});

test("keyboard focus indicator stays global and focus-visible only", () => {
  assert.match(
    globals,
    /:focus-visible \{\s*outline: 3px solid[^}]*--fs-brand-fixed/,
  );
});

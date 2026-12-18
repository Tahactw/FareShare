// Issue #1007: safety report selects must stay dark/token-styled.
// Both selects on /safety use the surface-2 token (dark #182024) with
// token text/border, and globals.css sets color-scheme per theme so the
// native dropdown list renders dark in dark mode. The styling is already
// on main; this contract locks it against regression to unstyled selects.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const safety = readFileSync(
  new URL("../src/app/safety/page.tsx", import.meta.url),
  "utf8",
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

test("both safety selects use surface-2 token styling", () => {
  assert.equal((safety.match(/<select/g) ?? []).length, 2);
  const selects = safety.match(/className="h-12 w-full[^"]*"/g) ?? [];
  assert.equal(selects.length, 2);
  for (const select of selects) {
    assert.match(select, /bg-\[var\(--fs-surface-2\)\]/);
    assert.match(select, /text-\[var\(--fs-text\)\]/);
    assert.match(select, /border-\[var\(--fs-border-subtle\)\]/);
  }
});

test("native dropdown follows theme color-scheme", () => {
  assert.match(
    globals,
    /html\[data-theme="dark"\] :is\(input, textarea, select\) \{ color-scheme: dark; \}/,
  );
  assert.match(
    globals,
    /html\[data-theme="light"\] :is\(input, textarea, select\) \{ color-scheme: light; \}/,
  );
});

test("dark surface-2 token is the reference dark select background", () => {
  assert.match(globals, /--fs-surface-2: #182024;/);
});

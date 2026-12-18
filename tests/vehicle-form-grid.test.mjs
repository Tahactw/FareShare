// Issue #999: /driver/vehicles make/model and year/color must be a
// 2-column grid (grid-cols-2 gap-3) with h-11 inputs and explicit
// light/dark borders, not cramped/overflowing cells at 390px.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/driver/vehicles/page.tsx", import.meta.url),
  "utf8",
);

test("vehicle form has two grid-cols-2 gap-3 rows", () => {
  const rows = page.match(/grid grid-cols-2 gap-3/g) ?? [];
  assert.equal(rows.length, 2);
});

test("inputs are h-11, full-width, min-w-0 with explicit border token", () => {
  assert.match(
    page,
    /fs-input !h-11 !min-h-11 w-full min-w-0 !rounded-xl !border-\[var\(--fs-border-subtle\)\]/,
  );
  assert.doesNotMatch(page, /!h-12|!min-h-12/);
});

test("grid labels cannot overflow their column", () => {
  const labels = page.match(/flex min-w-0 flex-col gap-1\.5/g) ?? [];
  assert.equal(labels.length, 4);
});

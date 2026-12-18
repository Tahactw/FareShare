// Issue #997: /commute/new earnings banner must show the seats × price
// breakdown and the explicit 0% commission message, gated on the same
// acceptance as submit (previewFareTotal) so it never previews a fare
// the publish button then rejects.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { previewFareTotal } from "../src/lib/normalize-digits.ts";

const page = readFileSync(
  new URL("../src/app/commute/new/page.tsx", import.meta.url),
  "utf8",
);

test("banner states 100% cash and 0% commission explicitly", () => {
  assert.match(page, /١٠٠٪ ليك كاش — ٠٪ عمولة/);
});

test("banner shows seats × price = total cash breakdown", () => {
  assert.match(page, /كراسي'?\} ×/);
  assert.match(page, /جنيه كاش كلها ليك/);
  assert.match(page, /moneyFmt\.format\(price\)/);
  assert.match(page, /moneyFmt\.format\(total\)/);
});

test("breakdown total is seats × price and rejects invalid input", () => {
  assert.equal(previewFareTotal(3, "40", 4), 120);
  assert.equal(previewFareTotal(3, "40.5", 4), 121.5);
  assert.equal(previewFareTotal(3, "", 4), null);
  assert.equal(previewFareTotal(3, "99999", 4), null);
  assert.equal(previewFareTotal(5, "40", 4), null);
});

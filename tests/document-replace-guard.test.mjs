// Regression coverage for issue #818 on top of the in-brand
// ConfirmSheet (#943): the approved-document guard must also cover
// keyboard activation of the file input itself, which never fires
// the label click. Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const page = readFileSync(
  join(
    new URL("../src/", import.meta.url).pathname,
    "app/driver/vehicles/page.tsx",
  ),
  "utf8",
);

test("file input carries its own approved-document click guard", () => {
  assert.match(page, /confirmedReplaceRef/);
  assert.match(
    page,
    /confirmedReplaceRef\.current === document\.type/,
    "one-shot pass is checked on the input click",
  );
  assert.match(
    page,
    /latest\?\.status === "approved"[\s\S]{0,200}setPendingReplaceType\(document\.type\)/,
    "approved status opens the replace sheet instead of the picker",
  );
});

test("confirm arms the one-shot pass before opening the picker", () => {
  const confirm = page.slice(page.indexOf("onConfirm={() => {"));
  assert.match(confirm, /confirmedReplaceRef\.current = type;/);
  assert.ok(
    confirm.indexOf("confirmedReplaceRef.current = type;") <
      confirm.indexOf("?.click()"),
    "pass is armed before the programmatic input click",
  );
});

test("open replace sheet blocks silent refresh and clears on identity change", () => {
  assert.match(page, /pendingReplaceTypeRef\.current !== null/);
  assert.match(page, /setPendingReplaceType\(null\);\s*\n\s*confirmedReplaceRef\.current = null;/);
});

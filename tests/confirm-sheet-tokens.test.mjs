// Regression coverage for #1388 (ConfirmSheet audit): the backdrop
// scrim must use the --fs-scrim design token instead of a hardcoded
// bg-black/60, and the destructive confirm button must use an
// --fs-on-danger token whose contrast on --fs-danger is >= 4.5:1 in
// BOTH themes (white on the dark #F87171 fill was 2.77:1).
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sheet = readFileSync(
  new URL("../src/components/ConfirmSheet.tsx", import.meta.url),
  "utf8",
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

// Effective token values live in the Design System v2 override blocks
// near the end of globals.css (they override the legacy :root/light
// values above them), so scan only from that marker onward.
const v2 = globals.slice(globals.indexOf("Design System v2"));

function tokenValues(name) {
  return [...v2.matchAll(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`, "g"))].map(
    (m) => m[1],
  );
}

function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("backdrop scrim uses the --fs-scrim token, no hardcoded black", () => {
  assert.doesNotMatch(sheet, /bg-black/);
  assert.match(sheet, /bg-\[var\(--fs-scrim\)\]/);
  const occurrences = globals.match(/--fs-scrim:/g) ?? [];
  assert.ok(occurrences.length >= 2, "--fs-scrim in dark and light");
});

test("destructive button text uses --fs-on-danger, not text-white", () => {
  assert.match(
    sheet,
    /bg-\[var\(--fs-danger\)\] text-\[var\(--fs-on-danger\)\]/,
  );
  assert.doesNotMatch(sheet, /--fs-danger\)\] text-white/);
});

test("--fs-on-danger contrast on --fs-danger is >= 4.5:1 in both themes", () => {
  const danger = tokenValues("--fs-danger");
  const onDanger = tokenValues("--fs-on-danger");
  assert.ok(danger.length >= 2, "--fs-danger in dark and light");
  assert.equal(
    onDanger.length,
    danger.length,
    "every --fs-danger theme value has an --fs-on-danger pair",
  );
  // In the v2 blocks the dark :root values come first, then the
  // html[data-theme="light"] values, so index pairing is theme pairing.
  danger.forEach((fill, i) => {
    const ratio = contrast(onDanger[i], fill);
    assert.ok(
      ratio >= 4.5,
      `theme ${i}: ${onDanger[i]} on ${fill} is ${ratio.toFixed(2)}:1, need >= 4.5:1`,
    );
  });
});

test("sheet keeps its a11y contract (dialog, cancel-safe, 52px, motion)", () => {
  assert.match(sheet, /role="dialog"/);
  assert.match(sheet, /aria-modal="true"/);
  assert.match(sheet, /aria-labelledby=\{titleId\}/);
  assert.match(sheet, /aria-describedby=\{description \? descriptionId : undefined\}/);
  assert.match(sheet, /useDialogA11y<HTMLDivElement>\(open, onCancel\)/);
  assert.match(sheet, /initialFocus = "cancel"/);
  assert.equal((sheet.match(/min-h-\[52px\]/g) ?? []).length, 2);
  assert.match(sheet, /useReducedMotion/);
});

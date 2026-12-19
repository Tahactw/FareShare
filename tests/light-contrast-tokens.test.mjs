// Light-mode WCAG AA contrast for text tokens (#1009). Parses the
// final light token values from globals.css and computes real
// contrast ratios — a token edit that drops a text color under
// 4.5:1 on the light backgrounds fails here, not in an audit PDF.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

// Last definition wins in the cascade for same-specificity blocks;
// the final html[data-theme="light"] token block is the authority,
// falling back to earlier light blocks for tokens it doesn't set.
function lightToken(name) {
  const re = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`, "g");
  const matches = [...css.matchAll(re)];
  assert.ok(matches.length > 0, `${name} not defined`);
  return matches[matches.length - 1][1];
}

function luminance(hex) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [1, 3, 5].map((i) => f(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const CANVAS = "#F4F2ED";
const SURFACE = "#FFFFFF";
const SURFACE_2 = "#ECE9E2";

for (const name of [
  "--fs-text",
  "--fs-muted",
  "--fs-text-subtle",
  "--fs-brand-text",
  "--fs-success",
  "--fs-danger",
  "--fs-warning",
  "--fs-amber-text",
  "--fs-c-amber-text",
  "--fs-info",
]) {
  test(`light ${name} meets AA 4.5:1 on canvas/surface/surface-2`, () => {
    const fg = lightToken(name);
    for (const bg of [CANVAS, SURFACE, SURFACE_2]) {
      assert.ok(
        contrast(fg, bg) >= 4.5,
        `${name} ${fg} on ${bg} is ${contrast(fg, bg).toFixed(2)}:1`,
      );
    }
  });
}

for (const [fgName, bgName] of [
  ["--fs-danger-text", "--fs-danger-bg"],
  ["--fs-warning-text", "--fs-warning-bg"],
  ["--fs-info-text", "--fs-info-bg"],
  ["--fs-on-success", "--fs-success"],
  ["--fs-on-danger", "--fs-danger"],
  ["--fs-on-hero", "--fs-hero-dark"],
  ["--fs-on-hero-muted", "--fs-hero-dark"],
]) {
  test(`light ${fgName} meets AA 4.5:1 on ${bgName}`, () => {
    const ratio = contrast(lightToken(fgName), lightToken(bgName));
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
  });
}

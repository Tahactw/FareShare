// Dark-mode WCAG AA contrast for text tokens (#1273, mirror of the
// #1009 light audit in light-contrast-tokens.test.mjs). Parses the
// final dark token values from globals.css and computes real
// contrast ratios — a token edit that drops a text color under
// 4.5:1 on the dark backgrounds fails here, not in an audit PDF.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

// Dark values live in :root blocks (later :root blocks override
// earlier ones); html[data-theme="light"] blocks are excluded.
const rootBlocks = [...css.matchAll(/(?:^|\n):root\s*\{([^}]*)\}/g)]
  .map((m) => m[1])
  .join("\n");

function darkToken(name) {
  const re = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`, "g");
  const matches = [...rootBlocks.matchAll(re)];
  assert.ok(matches.length > 0, `${name} not defined in a :root block`);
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

// rgba tint composited over a solid background, as the browser paints it.
function blend([r, g, b, a], bgHex) {
  const [br, bg, bb] = [1, 3, 5].map((i) => parseInt(bgHex.slice(i, i + 2), 16));
  const ch = (fg, back) => Math.round(fg * a + back * (1 - a)).toString(16).padStart(2, "0");
  return `#${ch(r, br)}${ch(g, bg)}${ch(b, bb)}`;
}

const CANVAS = "#090C0E";
const SURFACE_1 = "#111619";
const SURFACE_2 = "#182024";
const SURFACE_3 = "#202B30";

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
  test(`dark ${name} meets AA 4.5:1 on canvas/surface-1/surface-2/surface-3`, () => {
    const fg = darkToken(name);
    for (const bg of [CANVAS, SURFACE_1, SURFACE_2, SURFACE_3]) {
      assert.ok(
        contrast(fg, bg) >= 4.5,
        `${name} ${fg} on ${bg} is ${contrast(fg, bg).toFixed(2)}:1`,
      );
    }
  });
}

// Alert/badge text on its own rgba tint, composited over surface-1
// (the lightest realistic card the tint sits on is surface-2; the
// canvas case is covered by the solid-background tests above).
for (const [fgName, tint] of [
  ["--fs-danger-text", [248, 113, 113, 0.14]],
  ["--fs-warning-text", [251, 191, 36, 0.14]],
  ["--fs-info-text", [56, 189, 248, 0.14]],
  ["--fs-success-text", [52, 211, 153, 0.14]],
  ["--fs-amber-text", [255, 176, 58, 0.14]],
  ["--fs-c-amber-text", [251, 191, 36, 0.12]],
  ["--fs-warning", [255, 150, 5, 0.16]], // orange-soft badge (DriverSubscriptionHistory)
]) {
  test(`dark ${fgName} meets AA 4.5:1 on its tint over surface-1/surface-2`, () => {
    const fg = darkToken(fgName);
    for (const base of [SURFACE_1, SURFACE_2]) {
      const bg = blend(tint, base);
      assert.ok(
        contrast(fg, bg) >= 4.5,
        `${fgName} ${fg} on ${bg} (tint over ${base}) is ${contrast(fg, bg).toFixed(2)}:1`,
      );
    }
  });
}

for (const [fgName, bgName] of [
  ["--fs-on-brand", "--fs-brand"],
  ["--fs-on-success", "--fs-success"],
  ["--fs-on-danger", "--fs-danger"],
  ["--fs-on-hero", "--fs-hero-dark"],
  ["--fs-on-hero-muted", "--fs-hero-dark"],
]) {
  test(`dark ${fgName} meets AA 4.5:1 on ${bgName}`, () => {
    const ratio = contrast(darkToken(fgName), darkToken(bgName));
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
  });
}

// Dead legacy tokens (#1277): --fs-primary / --fs-slate were defined
// in both themes, used nowhere, and computed under AA — a trap for
// the next agent who reaches for them. They stay removed: either
// name may return only with a real var() use in src/public AND AA
// values in both themes, never as a dead definition.
const lightBlocks = [...css.matchAll(/html\[data-theme="light"\]\s*\{([^}]*)\}/g)]
  .map((m) => m[1])
  .join("\n");

function lightToken(name) {
  const re = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`, "g");
  const matches = [...lightBlocks.matchAll(re)];
  assert.ok(matches.length > 0, `${name} not defined in a light block`);
  return matches[matches.length - 1][1];
}

for (const name of ["--fs-primary", "--fs-slate"]) {
  test(`${name} is not a dead definition (use + AA in both themes, or absent)`, () => {
    if (!new RegExp(`${name}\\s*:`).test(css)) return;
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const files = ["src", "public"]
      .flatMap((dir) =>
        readdirSync(path.join(root, dir), { recursive: true })
          .filter((f) => /\.(tsx?|jsx?|css|html)$/.test(f))
          .map((f) => path.join(dir, f)),
      )
      .filter((f) => f !== path.join("src", "app", "globals.css"));
    assert.ok(files.length > 50, "src/public census unexpectedly small");
    const used = files.some((f) =>
      readFileSync(path.join(root, f), "utf8").includes(`var(${name})`),
    );
    assert.ok(
      used,
      `${name} is defined in globals.css but never used via var(${name}) in src/public — remove the dead token`,
    );
    for (const bg of [CANVAS, SURFACE_1]) {
      assert.ok(
        contrast(darkToken(name), bg) >= 4.5,
        `dark ${name} ${darkToken(name)} on ${bg} is ${contrast(darkToken(name), bg).toFixed(2)}:1`,
      );
    }
    for (const bg of ["#F6F4EF", "#FFFFFF"]) {
      assert.ok(
        contrast(lightToken(name), bg) >= 4.5,
        `light ${name} ${lightToken(name)} on ${bg} is ${contrast(lightToken(name), bg).toFixed(2)}:1`,
      );
    }
  });
}

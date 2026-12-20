// Regression coverage for issue #1351: globals.css component classes
// (and the dark/light utility remaps) hardcoded raw hex/rgba outside
// the token definition blocks — 141 declaration values on main
// 0dc9735. All now resolve through tokens: *-fixed bases hold the
// exact former value in BOTH themes (alpha variants use
// color-mix(in srgb, var(--fs-*-fixed) N%, transparent), which
// resolves to the exact former rgba), paired dark/light component
// values flip via semantic tokens, and theme-scoped remap rules use
// the existing token that is exact in that theme (or a --fs-remap-*
// token where none existed). Selector class names containing escaped
// hex (e.g. .text-\[#FF9605\]) are not colors and stay.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

// Strip comments, preserving line structure.
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, (m) =>
  "\n".repeat(m.split("\n").length - 1),
);
const lines = stripped.split("\n");

// Token definition blocks: a bare :root / html[data-theme=...] rule.
function tokenBlockLines() {
  const inside = new Set();
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (
      s === ":root {" ||
      s === 'html[data-theme="light"] {' ||
      s === 'html[data-theme="dark"] {'
    ) {
      let depth = 0;
      for (let j = i; j < lines.length; j++) {
        depth += (lines[j].match(/\{/g) ?? []).length;
        depth -= (lines[j].match(/\}/g) ?? []).length;
        inside.add(j);
        if (j > i && depth === 0) break;
      }
    }
  }
  return inside;
}

test("no raw hex/rgba in globals.css outside token definition blocks", () => {
  const inside = tokenBlockLines();
  assert.ok(inside.size > 100, "token blocks found");
  const offenders = [];
  lines.forEach((line, i) => {
    if (inside.has(i)) return;
    // Escaped-hex selector class names are not declaration colors.
    const decl = line.replace(/\\\[\\#[0-9A-Fa-f]+\\\]/g, "");
    for (const m of decl.matchAll(
      /#[0-9A-Fa-f]{3,8}\b|rgba?\([^)]*\)/g,
    )) {
      offenders.push(`line ${i + 1}: ${m[0]} in ${line.trim()}`);
    }
  });
  assert.deepEqual(offenders, []);
});

// Exact former values, [dark, light]. *-fixed and --fs-remap-* are
// identical in both themes; paired component tokens flip.
const TOKENS = {
  "--fs-brand-fixed": ["#FF9605", "#FF9605"],
  "--fs-brand-accent-fixed": ["#FFB03A", "#FFB03A"],
  "--fs-success-fixed": ["#34D399", "#34D399"],
  "--fs-danger-fixed": ["#F87171", "#F87171"],
  "--fs-ink-fixed": ["#171717", "#171717"],
  "--fs-white-fixed": ["#FFFFFF", "#FFFFFF"],
  "--fs-black-fixed": ["#000000", "#000000"],
  "--fs-on-brand-fixed": ["#141A1C", "#141A1C"],
  "--fs-selection-bg": ["#BAE6FD", "#FFE3B3"],
  "--fs-selection-text": ["#0C4A6E", "#7C3A00"],
  "--fs-attribution-bg": ["rgba(18,24,26,0.8)", "rgba(255,255,255,0.85)"],
  "--fs-info-icon-bg": ["rgba(125,211,252,0.14)", "rgba(3,105,161,0.10)"],
  "--fs-segmented-bg": ["rgba(0,0,0,0.22)", "rgba(20,26,28,0.06)"],
  "--fs-a-card-border": ["#2C3D42", "#E3DFD7"],
  "--fs-a-auth-bg": ["#161F22", "#FFFFFF"],
  "--fs-a-eyebrow-bg": ["rgba(255,150,5,0.14)", "#FFF3E0"],
  "--fs-a-google-bg": ["#232F33", "#FFFFFF"],
  "--fs-a-field-bg": ["#1E292D", "#F7F5F0"],
  "--fs-a-chip-teal-bg": ["rgba(52,211,153,0.12)", "rgba(13,148,136,0.10)"],
  "--fs-a-chip-teal-text": ["#34D399", "#0F766E"],
  "--fs-remap-slate-text": ["#C9D6D9", "#C9D6D9"],
  "--fs-remap-info-bg": ["rgba(76,105,113,0.28)", "rgba(76,105,113,0.28)"],
};

test("component tokens keep the exact former values in both themes", () => {
  for (const [token, [dark, light]] of Object.entries(TOKENS)) {
    const defs = [
      ...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, "g")),
    ].map((m) => m[1].trim());
    assert.deepEqual(defs, [dark, light], token);
  }
});

test("alpha variants resolve through color-mix on fixed bases", () => {
  const mixes = css.match(
    /color-mix\(in srgb, var\(--fs-[a-z-]+\) \d+%, transparent\)/g,
  );
  assert.ok(mixes && mixes.length >= 40, `color-mix uses: ${mixes?.length}`);
});

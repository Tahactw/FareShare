// Regression (remy-work 2026-12-21): the custom-destination inputs
// (commute/new, cap 50, two mode variants sharing one state) and the
// admin safety-report close-note textarea (cap 1000) were the last
// free-text fields capping unconditionally in onChange. Rewriting a
// controlled value mid-IME-composition truncates/cancels composition
// (Android Gboard Arabic prediction); every sibling field leaves
// composition alone and caps on composition end. Contract: isComposing
// guard in onChange + capCodePoints(currentTarget.value) on
// onCompositionEnd, same as the sibling-maxlength fields.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const count = (src, re) => (src.match(re) ?? []).length;

test("custom-destination inputs guard IME composition", () => {
  const src = read("src/app/commute/new/page.tsx");
  assert.equal(count(src, /isComposing/g), 2);
  assert.equal(count(src, /onCompositionEnd/g), 2);
  // onChange + onCompositionEnd per variant.
  assert.equal(count(src, /capCodePoints\(/g), 4);
  assert.match(src, /capCodePoints\(\s*event\.currentTarget\.value/);
});

test("admin safety close-note guards IME composition", () => {
  const src = read("src/components/AdminSafetyReports.tsx");
  assert.equal(count(src, /isComposing/g), 1);
  assert.equal(count(src, /onCompositionEnd/g), 1);
  assert.equal(count(src, /capCodePoints\([^)]*1000\)/g), 2);
  assert.match(src, /capCodePoints\(e\.currentTarget\.value, 1000\)/);
});

test("no unconditional capCodePoints onChange remains in src", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(full);
      return entry.name.endsWith(".tsx") ? [full] : [];
    });
  const offenders = [];
  for (const file of walk(path.join(root, "src"))) {
    const src = readFileSync(file, "utf8");
    if (/onChange=\{\(?\w+\)? => set\w+\(capCodePoints\(/.test(src)) {
      offenders.push(path.relative(root, file));
    }
    // Every tsx file capping in onChange must carry the IME guard.
    if (src.includes("capCodePoints(") && !src.includes("isComposing")) {
      offenders.push(`${path.relative(root, file)}: no isComposing`);
    }
  }
  assert.deepEqual(offenders, []);
});

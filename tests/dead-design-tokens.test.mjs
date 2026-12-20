// Dead / shadowed design-token census (#1280, generalizing #1277).
// Every --fs-* token defined in globals.css must have a real var()
// use somewhere in src/ or public/ (globals.css itself counts: its
// component classes consume radius/ease/navy/hero-slate), or be on
// the explicit reserved allowlist below with a reason. A new dead
// token fails CI here instead of misleading the next agent.
//
// Census on main cc308cb (2026-12-20): 82 tokens defined, exactly 4
// with zero exact var() uses — --fs-secondary (legacy alias of
// --fs-success, removed in #1280) plus --fs-canvas, --fs-orange
// and --fs-surface-elevated (reserved, allowlisted below; note
// var(--fs-orange-soft) is a different token, 52 uses). Dash's
// other #1280 examples are in fact used: --fs-navy (5),
// --fs-nav-border (1), --fs-hero-slate (1), radius tokens (1-2
// each) and --fs-ease (6), inside globals.css component classes
// and/or pages.
//
// Also guarded: the same token defined twice inside ONE block (the
// first definition is silently shadowed — legacy dark --fs-danger
// #DC2626 under #F87171, removed in #1280). Redefinition across
// blocks is the deliberate Design System v2 override pattern and
// stays allowed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(path.join(root, "src/app/globals.css"), "utf8");

// Reserved design-system names kept despite zero var() uses.
// Removing one means deleting it here and in globals.css together.
const RESERVED = new Map([
  [
    "--fs-canvas",
    "base of the DS v2 canvas/surface-1..3 scale; pages use its alias --fs-bg",
  ],
  [
    "--fs-orange",
    "orange family base name (#1280: keep reserved family); pages use --fs-brand / --fs-orange-soft",
  ],
  [
    "--fs-surface-elevated",
    "DS v2 alias of --fs-surface-alt, kept as a scale name",
  ],
]);

function definedTokens() {
  const names = new Set();
  for (const m of css.matchAll(/(--fs-[a-z0-9-]+)\s*:/g)) names.add(m[1]);
  return names;
}

function usedTokens() {
  const files = ["src", "public"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true })
      .filter((f) => /\.(tsx?|jsx?|css|html|json)$/.test(f))
      .map((f) => path.join(dir, f)),
  );
  assert.ok(files.length > 50, "src/public census unexpectedly small");
  const used = new Set();
  for (const f of files) {
    const text = readFileSync(path.join(root, f), "utf8");
    for (const m of text.matchAll(/var\(\s*(--fs-[a-z0-9-]+)/g)) {
      used.add(m[1]);
    }
  }
  return used;
}

test("every defined --fs-* token is used or reserved-allowlisted", () => {
  const used = usedTokens();
  const dead = [...definedTokens()]
    .filter((name) => !used.has(name) && !RESERVED.has(name))
    .sort();
  assert.deepEqual(
    dead,
    [],
    `dead design tokens (zero var() uses in src/public): ${dead.join(", ")} — ` +
      "remove them, use them, or add to RESERVED in this test with a reason",
  );
});

test("reserved allowlist has no stale entries", () => {
  const defined = definedTokens();
  const used = usedTokens();
  for (const name of RESERVED.keys()) {
    assert.ok(defined.has(name), `${name} is allowlisted but no longer defined — drop the entry`);
    assert.ok(!used.has(name), `${name} is allowlisted but now used — drop the entry`);
  }
});

test("no --fs-* token is defined twice inside one CSS block", () => {
  const shadowed = [];
  for (const block of css.matchAll(/^([^\n{]+)\{([^}]*)\}/gm)) {
    const names = [...block[2].matchAll(/(--fs-[a-z0-9-]+)\s*:/g)].map(
      (m) => m[1],
    );
    const seen = new Set();
    for (const name of names) {
      if (seen.has(name)) {
        shadowed.push(`${name} in "${block[1].trim()}"`);
      }
      seen.add(name);
    }
  }
  assert.deepEqual(
    shadowed,
    [],
    `shadowed same-block definitions: ${shadowed.join(", ")}`,
  );
});

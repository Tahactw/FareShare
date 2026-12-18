// Regression coverage for the in-brand confirmation sheet (#943):
// the admin rejection-reason normalization that used to live inline
// behind window.prompt. Pure logic only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_REJECTION_REASON,
  normalizeRejectionReason,
} from "../src/lib/rejection-reason.ts";

test("empty or whitespace-only reason falls back to the default", () => {
  assert.equal(normalizeRejectionReason(""), DEFAULT_REJECTION_REASON);
  assert.equal(normalizeRejectionReason("   \n  "), DEFAULT_REJECTION_REASON);
});

test("reason is trimmed and kept as written", () => {
  assert.equal(normalizeRejectionReason("  الصورة مش واضحة  "), "الصورة مش واضحة");
});

test("reason is capped at 500 code points without splitting surrogates", () => {
  const capped = normalizeRejectionReason("😀".repeat(600));
  assert.equal([...capped].length, 500);
  assert.equal(capped, "😀".repeat(500));
});

test("no window.confirm/alert/prompt call remains in src/", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry)) {
        const text = readFileSync(path, "utf8");
        // Strip comments so historical mentions don't count as calls.
        const code = text
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/.*$/gm, "");
        if (/window\.(confirm|alert|prompt)\s*\(/.test(code)) {
          offenders.push(path);
        }
      }
    }
  };
  walk(new URL("../src", import.meta.url).pathname);
  assert.deepEqual(offenders, []);
});

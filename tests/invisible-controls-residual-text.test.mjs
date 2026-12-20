// Residual invisible-control class (pr-watch 2026-12-21 00:55):
// #1493 stripped chat/name/vehicle text, but safety description +
// resolution note, settlement dispute reason and both rejection
// reasons still stored trim() only and render to another person
// (admin queue, other settlement party, rejected user + their
// notification). Multiline variant preserves tab/newline/CR.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripInvisibleControlsMultiline } from "../src/lib/invisible-controls.ts";
import { normalizeDisputeReason } from "../src/lib/settlement-dispute.ts";
import {
  normalizeRejectionReason,
  DEFAULT_REJECTION_REASON,
} from "../src/lib/rejection-reason.ts";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("multiline strip removes bidi/invisible, keeps tab/newline/CR + ZWNJ/ZWJ", () => {
  assert.equal(
    stripInvisibleControlsMultiline("سطر أول\u202e123\u202c\nسطر تاني\tتمام\r\n"),
    "سطر أول123\nسطر تاني\tتمام\r\n",
  );
  assert.equal(stripInvisibleControlsMultiline("a\u0007b\u0085c\u2066d\u2069e\ufefff"), "abcdef");
  assert.equal(stripInvisibleControlsMultiline("محمد\u200cرضا 👨\u200d👩"), "محمد\u200cرضا 👨\u200d👩");
  assert.equal(stripInvisibleControlsMultiline("\u202a\u2060\u200b"), "");
});

test("dispute/rejection normalizers strip before trim/cap", () => {
  assert.equal(normalizeDisputeReason("  دفعت\u202e كاش  "), "دفعت كاش");
  assert.equal(normalizeDisputeReason("\u202e\u2066  "), null);
  // Code-point cap: 300 emoji -> 280 whole emoji, no split surrogate.
  assert.equal([...normalizeDisputeReason("😀".repeat(300))].length, 280);
  assert.equal(normalizeRejectionReason("\u202eالصورة مش واضحة"), "الصورة مش واضحة");
  assert.equal(normalizeRejectionReason("\u202e\u2066"), DEFAULT_REJECTION_REASON);
});

test("write sites strip safety/resolution/verification-rejection text", () => {
  assert.match(
    read("src/app/safety/page.tsx"),
    /const cleanDescription = stripInvisibleControlsMultiline\(description\)\.trim\(\);/,
  );
  const safety = read("src/components/AdminSafetyReports.tsx");
  assert.match(safety, /patch\.resolution_note =\s*\n?\s*stripInvisibleControlsMultiline\(note\)\.trim\(\) \|\| null;/);
  assert.match(safety, /noteRequired &&\s*!stripInvisibleControlsMultiline\(note\)\.trim\(\)/);
  assert.match(
    read("src/app/admin/verifications/page.tsx"),
    /rejectionReason = stripInvisibleControlsMultiline\(reasonOverride \?\? ""\)\.trim\(\);/,
  );
});

test("migration CHECKs cover the five residual columns, tab/LF/CR exempt", () => {
  const sql = read("migrations/20261221020000_invisible_controls_residual_text.sql");
  for (const [table, col] of [
    ["safety_reports", "description"],
    ["safety_reports", "resolution_note"],
    ["settlements", "dispute_reason"],
    ["verification_submissions", "rejection_reason"],
    ["driver_subscriptions", "rejection_reason"],
  ]) {
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${table}`));
    assert.ok(sql.includes(`${col} !~`), `${table}.${col}`);
  }
  assert.ok(sql.includes("[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F"), "tab/LF/CR exempt");
  assert.match(read("supabase/01_schema_bundle.sql"), /20261221020000_invisible_controls_residual_text/);
});

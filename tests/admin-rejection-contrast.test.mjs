// Regression coverage for issue #1005: admin rejection fields must stay
// readable in the dark theme. Reference (GitHub rejection modal, via the
// issue): bg #182024, border white/15, text #F5F7F8 — in design tokens
// that is --fs-surface-2, --fs-border-strong (white/16 dark), --fs-text.
// The placeholder must use --fs-text-muted, not --fs-text-subtle: subtle
// on surface-2 is ~3.3:1 in dark (below AA), muted is ~6.8:1.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcRoot = new URL("../src/", import.meta.url).pathname;
const verifications = readFileSync(
  join(srcRoot, "app/admin/verifications/page.tsx"),
  "utf8",
);
const subscriptions = readFileSync(
  join(srcRoot, "components/AdminDriverSubscriptions.tsx"),
  "utf8",
);
const safetyReports = readFileSync(
  join(srcRoot, "components/AdminSafetyReports.tsx"),
  "utf8",
);

test("verifications rejection field uses the readable token trio", () => {
  assert.match(
    verifications,
    /border-\[var\(--fs-border-strong\)\] bg-\[var\(--fs-surface-2\)\][^"]*text-\[var\(--fs-text\)\][^"]*placeholder:text-\[var\(--fs-text-muted\)\]/,
  );
});

test("payment-proof rejection textarea uses the readable token trio", () => {
  assert.match(
    subscriptions,
    /id="admin-reject-reason"[\s\S]*?border-\[var\(--fs-border-strong\)\] bg-\[var\(--fs-surface-2\)\][^"]*text-\[var\(--fs-text\)\][^"]*placeholder:text-\[var\(--fs-text-muted\)\]/,
  );
});

test("safety-report closing textarea uses the readable token trio", () => {
  assert.match(
    safetyReports,
    /border-\[var\(--fs-border-strong\)\] bg-\[var\(--fs-surface-2\)\][^"]*text-\[var\(--fs-text\)\][^"]*placeholder:text-\[var\(--fs-text-muted\)\]/,
  );
});

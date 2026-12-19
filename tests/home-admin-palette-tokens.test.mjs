// Regression coverage for issue #1265: the last two hardcoded-palette
// spots outside /matches and meetup — the home pending-driver banner
// (amber-50 cream panel in dark theme) and the admin approve button
// (bg-emerald-600) — must use --fs-* theme tokens. Audit also caught
// the admin reject-confirm button's hardcoded bg-[#DC2626] and the
// reject outline's rgba(220,38,38,0.4) border in the same file.
// Solid success/danger fills pair with --fs-on-success/--fs-on-danger
// text tokens (ink on the light dark-theme fills, white on the deep
// light-theme fills) so contrast holds in both themes.
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const home = readFileSync(
  new URL("../src/app/home/HomeClient.tsx", import.meta.url),
  "utf8",
);
const admin = readFileSync(
  new URL("../src/app/admin/verifications/page.tsx", import.meta.url),
  "utf8",
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

const PALETTE =
  /(?:bg|text|border)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+/g;

test("home and admin verifications have zero hardcoded palette classes", () => {
  assert.deepEqual(home.match(PALETTE) ?? [], []);
  assert.deepEqual(admin.match(PALETTE) ?? [], []);
  assert.doesNotMatch(admin, /bg-\[#DC2626\]/);
  assert.doesNotMatch(admin, /border-\[rgba\(220,38,38/);
});

test("home pending banner uses warning token tints", () => {
  assert.match(
    home,
    /aria-labelledby="home-driver-pending-heading" className="[^"]*border-\[var\(--fs-warning-border\)\] bg-\[var\(--fs-warning-bg\)\][^"]*text-\[var\(--fs-warning-text\)\]/,
  );
});

test("admin approve/reject actions use success/danger tokens", () => {
  assert.match(
    admin,
    /bg-\[var\(--fs-success\)\][^"]*text-\[var\(--fs-on-success\)\]/,
  );
  assert.match(
    admin,
    /border-\[var\(--fs-danger-border\)\] bg-\[var\(--fs-c-danger-bg\)\][^"]*text-\[var\(--fs-danger\)\]/,
  );
  assert.match(
    admin,
    /bg-\[var\(--fs-danger\)\][^"]*text-\[var\(--fs-on-danger\)\]/,
  );
});

test("warning/danger/on-fill tokens exist in both themes", () => {
  for (const token of [
    "--fs-warning-bg",
    "--fs-warning-border",
    "--fs-warning-text",
    "--fs-danger-border",
    "--fs-on-success",
    "--fs-on-danger",
  ]) {
    const occurrences = globals.match(new RegExp(`${token}:`, "g")) ?? [];
    assert.equal(occurrences.length, 2, `${token} in dark (:root) and light`);
  }
});

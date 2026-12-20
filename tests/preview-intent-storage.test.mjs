// Issue #1293: fareshare_preview_intent was read and spread over the
// preview fallback in matches/page.tsx, but nothing in src/ ever writes
// the key and no sign-out path cleared it — a stale value from a
// previous user on a shared device survived sign-out forever and could
// override the preview identity (user_id/campus_id/status). The dead
// read is removed entirely, and every sign-out path clears the legacy
// key so an old stored value cannot outlive the session either.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const matches = read("src/app/matches/page.tsx");
const profile = read("src/app/profile/page.tsx");
const authCallback = read("src/app/auth/callback/page.tsx");
const onboarding = read("src/app/onboarding/page.tsx");

function srcFiles(dir) {
  return readdirSync(new URL(`../${dir}`, import.meta.url), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return srcFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

test("no src/ code reads or writes fareshare_preview_intent", () => {
  for (const path of srcFiles("src")) {
    const source = read(path);
    assert.doesNotMatch(
      source,
      /(?:getItem|setItem)\(\s*["']fareshare_preview_intent["']\s*\)/,
      `${path} must not read or write fareshare_preview_intent`,
    );
  }
});

test("readPreviewIntent returns only the pinned preview fallback", () => {
  const helper =
    matches.match(/function readPreviewIntent\([\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(helper, "readPreviewIntent helper must exist");
  assert.doesNotMatch(helper, /localStorage/);
  assert.doesNotMatch(helper, /\.\.\.saved/);
  assert.match(helper, /user_id: 'preview-user'/);
  assert.match(helper, /campus_id: 'preview-campus'/);
  assert.match(helper, /status: 'searching'/);
});

test("every sign-out path clears the legacy fareshare_preview_intent", () => {
  const cases = [
    ["profile", profile],
    ["auth/callback", authCallback],
    ["onboarding", onboarding],
  ];
  for (const [name, source] of cases) {
    const signOuts = (source.match(/\.signOut\(\)/g) ?? []).length;
    const clears = (
      source.match(/removeItem\(["']fareshare_preview_intent["']\)/g) ?? []
    ).length;
    assert.ok(signOuts > 0, `${name}: expected a signOut call`);
    assert.ok(
      clears >= signOuts,
      `${name}: ${signOuts} signOut call(s) but only ${clears} preview-intent clear(s)`,
    );
  }
});

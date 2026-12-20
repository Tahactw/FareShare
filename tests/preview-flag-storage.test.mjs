// fareshare_preview was write-only: AuthClient stored "1" on
// unconfigured-backend preview entry, but nothing in src/ reads the
// key (preview is decided by isBackendConfigured()) and no sign-out
// path cleared it, so a stale flag persisted on a shared device.
// The write is removed (legacy value purged at that site instead)
// and every sign-out path clears the legacy key, mirroring the
// fareshare_preview_trip/_intent and fareshare_user_email patterns.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const authClient = read("src/app/auth/AuthClient.tsx");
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

test("no src/ code reads or stores fareshare_preview", () => {
  for (const path of srcFiles("src")) {
    const source = read(path);
    assert.doesNotMatch(
      source,
      /(?:getItem|setItem)\(\s*["']fareshare_preview["']/,
      `${path} must not read or write fareshare_preview`,
    );
    // storeHint(key, value) writes unless value is null (purge).
    for (const match of source.matchAll(
      /storeHint\(\s*["']fareshare_preview["']\s*,\s*([^)]*)\)/g,
    )) {
      assert.equal(
        match[1].trim(),
        "null",
        `${path} must only purge fareshare_preview via storeHint`,
      );
    }
  }
});

test("preview entry purges the legacy fareshare_preview", () => {
  assert.match(authClient, /storeHint\("fareshare_preview", null\)/);
});

test("every sign-out path clears the legacy fareshare_preview", () => {
  const cases = [
    ["profile", profile],
    ["auth/callback", authCallback],
    ["onboarding", onboarding],
  ];
  for (const [name, source] of cases) {
    const signOuts = (source.match(/\.signOut\(\)/g) ?? []).length;
    const clears = (
      source.match(/removeItem\(["']fareshare_preview["']\)/g) ?? []
    ).length;
    assert.ok(signOuts > 0, `${name}: expected a signOut call`);
    assert.ok(
      clears >= signOuts,
      `${name}: ${signOuts} signOut call(s) but only ${clears} preview clear(s)`,
    );
  }
});

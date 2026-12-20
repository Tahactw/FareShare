// Issue #1304: fareshare_user_email was written to localStorage on
// email sign-in/sign-up (AuthClient) and after the Google callback,
// but nothing in src/ ever reads it — dead PII at rest for the whole
// session lifetime, exposed to any XSS or shared-device inspection
// for no consumer. The writes are removed; both sign-in paths purge
// the legacy key instead so a stale value from an older build dies
// immediately, and every existing sign-out/rejection removeItem
// cleanup stays. fareshare_user_id has real readers and is untouched.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const authClient = read("src/app/auth/AuthClient.tsx");
const authCallback = read("src/app/auth/callback/page.tsx");
const profile = read("src/app/profile/page.tsx");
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

test("no src/ code writes or reads fareshare_user_email", () => {
  for (const path of srcFiles("src")) {
    const source = read(path);
    assert.doesNotMatch(
      source,
      /(?:getItem|setItem)\(\s*["']fareshare_user_email["']/,
      `${path} must not read or write fareshare_user_email`,
    );
    // storeHint(key, value) writes unless value is null (purge).
    const withoutPurges = source.replace(
      /storeHint\(\s*["']fareshare_user_email["']\s*,\s*null\s*\)/g,
      "",
    );
    assert.doesNotMatch(
      withoutPurges,
      /storeHint\(\s*["']fareshare_user_email["']/,
      `${path} must not store fareshare_user_email via storeHint`,
    );
  }
});

test("both sign-in paths purge the legacy fareshare_user_email", () => {
  assert.match(
    authClient,
    /storeHint\(\s*["']fareshare_user_email["']\s*,\s*null\s*\)/,
    "AuthClient must purge the legacy key on sign-in/sign-up",
  );
  const callbackClears = (
    authCallback.match(/removeItem\(["']fareshare_user_email["']\)/g) ?? []
  ).length;
  assert.ok(
    callbackClears >= 2,
    `auth/callback: expected rejection cleanup + sign-in purge, found ${callbackClears} clear(s)`,
  );
});

test("sign-out cleanup of fareshare_user_email remains", () => {
  for (const [name, source] of [
    ["profile", profile],
    ["onboarding", onboarding],
  ]) {
    assert.match(
      source,
      /removeItem\(["']fareshare_user_email["']\)/,
      `${name} sign-out must keep clearing fareshare_user_email`,
    );
  }
});

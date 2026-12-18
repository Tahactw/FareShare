// Regression coverage for issue #990: a guest who opens /onboarding
// directly must land on /auth carrying ?next=/onboarding so the
// onboarding intent survives sign-in. Static source scan only:
// no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcRoot = new URL("../src/", import.meta.url).pathname;
const onboarding = readFileSync(
  join(srcRoot, "app/onboarding/page.tsx"),
  "utf8",
);
const authPage = readFileSync(join(srcRoot, "app/auth/page.tsx"), "utf8");

test("guest redirect from /onboarding carries next=/onboarding", () => {
  assert.match(
    onboarding,
    /router\.replace\("\/auth\?mode=signin&next=\/onboarding"\)/,
  );
  assert.doesNotMatch(onboarding, /redirect=\/onboarding/);
});

test("university-email error redirects keep the onboarding intent", () => {
  const errorRedirects = onboarding.match(
    /router\.replace\("\/auth\?mode=signin&error=university_email[^"]*"\)/g,
  );
  assert.ok(errorRedirects, "expected university_email redirects");
  assert.equal(errorRedirects.length, 2);
  for (const redirect of errorRedirects) {
    assert.match(redirect, /&next=\/onboarding"\)$/);
  }
});

test("auth page reads the next param through the safe-path guard", () => {
  assert.match(authPage, /searchParams\.get\("next"\)/);
  assert.match(authPage, /safeInternalPath\(redirect\)/);
});

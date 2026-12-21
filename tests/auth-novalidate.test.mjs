// Regression coverage for issue #994: an empty submit on /auth must
// show the themed Arabic error banner, never Chrome's native English
// validation tooltip. The form carries noValidate and submitAuth
// re-checks, in Arabic, every rule the browser used to enforce
// (required name/email/password, minLength name/password).
// Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcRoot = new URL("../src/", import.meta.url).pathname;
const auth = readFileSync(join(srcRoot, "app/auth/AuthClient.tsx"), "utf8");

test("auth form suppresses native browser validation tooltips", () => {
  assert.match(auth, /<form onSubmit=\{handleSubmit\} noValidate /);
});

test("empty/short fields get themed Arabic errors instead", () => {
  // Signup name (was required + minLength=3; code points, not
  // UTF-16 units — see tests/name-min-code-points.test.mjs).
  assert.match(auth, /mode === "signup" && \[\.\.\.cleanName\]\.length < 3/);
  assert.match(
    auth,
    /اكتب اسمك بالكامل \(٣ حروف على الأقل\) عشان صحاب المشوار يعرفوك\./,
  );
  // Signup and recovery password (was required + minLength=8; code
  // points, not UTF-16 units — see tests/password-min-code-points).
  assert.match(auth, /mode === "signup" && \[\.\.\.password\]\.length < 8/);
  assert.equal(
    auth.match(/if \(\[\.\.\.password\]\.length < 8\)/g)?.length,
    1,
    "recovery checks password length before the mismatch check",
  );
  // Sign-in empty password (was required); no 8-char rule on sign-in,
  // so older short passwords are not locked out client-side.
  assert.match(auth, /mode === "signin" && !password/);
  assert.doesNotMatch(auth, /mode === "signin" && password\.length/);
});

test("themed error banner stays the single error surface", () => {
  assert.match(auth, /id="auth-error"\s+role="alert"/);
});

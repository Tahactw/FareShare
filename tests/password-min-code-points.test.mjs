// Regression (remy-work 2026-12-21): the password minimum
// («٨ حروف على الأقل») was checked with String.length (UTF-16
// units) at both client sites (signup + recovery) while the copy
// promises 8 characters and the Supabase server minimum is 8.
// Four emoji are 8 UTF-16 units but only 4 characters, so they
// passed the client check and were then rejected by the server
// instead of getting the clear inline Arabic error. Same class
// as the full-name minimum fix (tests/name-min-code-points).
// Contract: both password minimums count code points; sign-in
// keeps no length rule (older passwords are not locked out).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const auth = readFileSync(path.join(root, "src/app/auth/AuthClient.tsx"), "utf8");

test("signup password minimum counts code points, not UTF-16 units", () => {
  assert.match(auth, /mode === "signup" && \[\.\.\.password\]\.length < 8/);
  assert.doesNotMatch(auth, /password\.length < 8/);
});

test("recovery password minimum counts code points, not UTF-16 units", () => {
  assert.equal(
    auth.match(/if \(\[\.\.\.password\]\.length < 8\)/g)?.length,
    1,
    "recovery checks password length before the mismatch check",
  );
});

test("sign-in keeps no password length rule", () => {
  assert.match(auth, /mode === "signin" && !password/);
  assert.doesNotMatch(auth, /mode === "signin" && .*password.*\.length/);
});

test("four emoji are four code points but eight UTF-16 units", () => {
  assert.equal("😀😀😀😀".length, 8);
  assert.equal([..."😀😀😀😀"].length, 4);
});

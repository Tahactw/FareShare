// Sign-out must clear THIS device even when the revoke call fails
// (remy-work 2026-12-21).
//
// Every sign-out site (profile logout, onboarding x2 non-university
// enforcement, auth callback personal-Google rejection) called
// supabase.auth.signOut() with the default global scope and ignored
// the resolved { error }, catching only throws. In @supabase/auth-js
// _signOut, global scope returns { error } WITHOUT removing the local
// session when the admin revoke request fails with a non-401/403/404
// error (offline / 5xx); the local session is removed only after a
// successful revoke. So an offline logout navigated to /auth while
// the session stayed in storage — the next person on a shared device
// opened the app still signed in — and a rejected personal Google
// account kept its session despite the enforcement sign-out.
//
// Local scope removes the local session BEFORE its revoke request,
// so device sign-out never depends on the network (and local +
// retryable refresh failure removes it too). The fix centralizes in
// the backend getAuth().signOut wrapper: global first (revokes
// everywhere when online), local fallback only when global returns
// an error. The callback routes through the same wrapper instead of
// calling supabase.auth.signOut() directly.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backend = readFileSync(path.join(root, "src/lib/backend.ts"), "utf8");
const callback = readFileSync(
  path.join(root, "src/app/auth/callback/page.tsx"),
  "utf8",
);

test("backend signOut falls back to local scope only on global error", () => {
  const start = backend.indexOf("signOut: async () => {");
  assert.notEqual(start, -1, "getAuth().signOut wrapper not found");
  const body = backend.slice(start, backend.indexOf("requestPasswordReset", start));
  assert.match(
    body,
    /const \{ error \} = await client\.auth\.signOut\(\);/,
    "global sign-out result must be destructured, not discarded",
  );
  const errorCheck = body.indexOf("if (!error) return { error: null };");
  const localFallback = body.indexOf(
    'await client.auth.signOut({ scope: "local" });',
  );
  assert.notEqual(errorCheck, -1, "success must return before the fallback");
  assert.notEqual(localFallback, -1, "local-scope fallback missing");
  assert.ok(
    localFallback > errorCheck,
    "local fallback runs only when global returned an error",
  );
});

test("no sign-out site bypasses the wrapper with a direct auth.signOut", () => {
  assert.doesNotMatch(
    callback,
    /supabase\.auth\.signOut\(\)/,
    "callback must route through getAuth().signOut()",
  );
  assert.match(callback, /await getAuth\(\)\?\.signOut\(\);/);

  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const source = readFileSync(full, "utf8");
        if (/\.auth\.signOut\(/.test(source) && full !== path.join(root, "src/lib/backend.ts")) {
          offenders.push(path.relative(root, full));
        }
      }
    }
  };
  walk(path.join(root, "src"));
  assert.deepEqual(offenders, [], "direct auth.signOut outside backend.ts");
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Same-route client navigation between /auth variants (landing
// ?mode=signup vs header ?mode=signin, callback
// ?mode=signin&error=google_failed, sign-out ?error=push_release_failed,
// browser back/forward) reuses the component instance in the App
// Router. AuthClient seeds its mode and error state from the
// initialMode/initialError props via useState, so without a remount
// the form contradicts the URL: signup form under ?mode=signin, a
// URL error that never shows, or a stale error that never clears —
// while redirectTo, a live prop, silently updates underneath.
// AuthPageInner therefore keys AuthClient by mode + error code.
// Redirect-only changes must NOT remount (typed input survives; the
// redirectTo prop is already live), and the internal signin/signup
// toggle uses setMode, not the URL, so it stays unaffected. Same
// stale-state class as the trip-pages (#1470) and matches (#1476)
// keyed remounts.
const page = readFileSync(
  new URL("../src/app/auth/page.tsx", import.meta.url),
  "utf8",
);
const client = readFileSync(
  new URL("../src/app/auth/AuthClient.tsx", import.meta.url),
  "utf8",
);

test("auth page keys AuthClient by URL mode + error code", () => {
  assert.match(
    page,
    /<AuthClient\s+key=\{`\$\{initialMode\}\|\$\{errorCode \?\? ""\}`\}/,
    "AuthClient is keyed by initialMode and errorCode",
  );
  assert.match(
    page,
    /const initialMode = mode === "signup" \? "signup" : "signin";/,
    "initialMode derives from the mode search param",
  );
  assert.match(
    page,
    /const errorCode = searchParams\.get\("error"\);/,
    "errorCode derives from the error search param",
  );
});

test("redirect-only changes do not remount the form", () => {
  const keyLine = page.match(/key=\{`[^`]*`\}/)?.[0] ?? "";
  assert.ok(keyLine, "key template found");
  assert.doesNotMatch(
    keyLine,
    /redirect/,
    "key excludes redirect so typed input survives redirect-only nav",
  );
});

test("AuthClient still seeds mode/error from the keyed props", () => {
  assert.match(
    client,
    /const \[mode, setMode\] = useState<"signin" \| "signup">\(initialMode\);/,
    "mode state seeds from initialMode (the reason the key exists)",
  );
  assert.match(
    client,
    /const \[error, setError\] = useState<string \| null>\(initialError\);/,
    "error state seeds from initialError (the reason the key exists)",
  );
});

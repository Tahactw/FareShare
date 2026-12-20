import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Client-side navigation between /auth?mode=signin and
// /auth?mode=signup (the desktop header guest links, visible on
// /auth itself) reuses the same component instance in the App
// Router, so AuthClient's useState(initialMode) /
// useState(initialError) seeds never re-ran: the URL flipped to
// signup while the form stayed in signin mode, a stale
// google_failed/university_email banner stayed on screen, and a
// typed password carried into the other mode. The page wrapper
// therefore keys AuthClient by the URL mode + error code, forcing
// a remount when either changes. The in-form toggle switches mode
// without touching the URL, so it keeps the typed email; the
// redirect target is re-derived from searchParams on every render
// and passed as a fresh prop, so it must NOT be part of the key
// (a redirect-only change must not wipe the form).
test("auth page remounts AuthClient per URL mode + error", () => {
  const source = readFileSync(
    new URL("../src/app/auth/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /<AuthClient\s+key=\{`\$\{mode === "signup" \? "signup" : "signin"\}:\$\{errorCode \?\? ""\}`\}/,
    "AuthClient is keyed by normalized mode + error code",
  );
  assert.doesNotMatch(
    source,
    /key=\{[^}]*redirect/,
    "redirect target is not part of the remount key",
  );
  // The seeds the key protects must stay mount-only initial state.
  const client = readFileSync(
    new URL("../src/app/auth/AuthClient.tsx", import.meta.url),
    "utf8",
  );
  assert.match(client, /useState<"signin" \| "signup">\(initialMode\)/);
  assert.match(client, /useState<string \| null>\(initialError\)/);
});

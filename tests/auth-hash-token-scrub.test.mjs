// Auth hash token scrub: implicit-flow landings (Google callback,
// password recovery) carry access_token + refresh_token in the URL
// hash. The SDK captures params synchronously in createClient but
// clears the hash via `window.location.hash = ''`, which pushes a
// new history entry — Back restores the token-bearing URL — and on
// error landings it never clears the hash. Contract: getSupabaseClient
// replaceState-scrubs the secret hash params immediately after
// createClient (session establishment unaffected), preserving
// non-secret params (type=recovery, error) and history.state.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const backend = readFileSync(
  new URL("../src/lib/backend.ts", import.meta.url),
  "utf8",
);

test("scrub runs after createClient captures the URL params", () => {
  const createAt = backend.indexOf("supabaseClient = createClient(");
  const scrubAt = backend.indexOf("scrubAuthHashSecrets();", createAt);
  assert.ok(createAt !== -1, "createClient must exist");
  assert.ok(scrubAt > createAt, "scrub must follow createClient");
});

test("all secret hash params are removed", () => {
  for (const key of [
    "access_token",
    "refresh_token",
    "provider_token",
    "provider_refresh_token",
    "expires_in",
    "expires_at",
    "token_type",
  ]) {
    assert.match(backend, new RegExp(`"${key}"`));
  }
  assert.match(backend, /params\.delete\(key\)/);
});

test("non-secret params survive for recovery/error detection", () => {
  // type=recovery (AuthClient) and error/error_description
  // (auth callback) must not be in the secret list.
  const list = backend.match(
    /AUTH_HASH_SECRET_PARAMS = \[([\s\S]*?)\];/,
  )[1];
  assert.doesNotMatch(list, /"type"|"error"/);
  assert.match(backend, /rest \? `#\$\{rest\}` : ""/);
});

test("scrub uses replaceState and preserves history state", () => {
  assert.match(
    backend,
    /window\.history\.replaceState\(\s*window\.history\.state,/,
  );
  assert.doesNotMatch(backend, /replaceState\(\s*null/);
  assert.doesNotMatch(backend, /^\s*window\.location\.hash\s*=/m);
});

test("scrub is a no-op without secret params and never throws", () => {
  assert.match(
    backend,
    /if \(!AUTH_HASH_SECRET_PARAMS\.some\(\(key\) => params\.has\(key\)\)\) return;/,
  );
  const fn = backend.slice(
    backend.indexOf("function scrubAuthHashSecrets"),
    backend.indexOf("export function getSupabaseClient"),
  );
  assert.match(fn, /try \{/);
  assert.match(fn, /catch \{/);
});

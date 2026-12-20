// Issue #1366: every localStorage/sessionStorage purge ran only on
// explicit sign-out sites. Neither sign-in completion path (email
// sign-in/sign-up in AuthClient, Google callback success) purged
// previous-account keys, so signing in as a different account —
// after session expiry, or via /auth while the previous account was
// still signed in on a shared device — inherited the previous
// account's campus hint, preview trip, tracking keys, commute draft
// and scroll positions. Both sign-in completion paths must purge
// the full sign-out key set unconditionally (conditioning on the
// stored fareshare_user_id hint misses cases where the hint was
// already removed while other keys remain) before writing the new
// hint. fareshare_auth_redirect is the one exception in the
// callback: it stays consume-after-success there.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const authClient = read("src/app/auth/AuthClient.tsx");
const authCallback = read("src/app/auth/callback/page.tsx");

// Full sign-out purge set (see campus-id-signout / tracking-keys /
// commute-draft / scroll-positions guards).
const LOCAL_KEYS = [
  "fareshare_user_id",
  "fareshare_campus_id",
  "fareshare_user_email",
  "fareshare_preview_trip",
  "fareshare_preview_intent",
  "fareshare_preview",
];

function clearsKey(source, key) {
  // AuthClient purges via storeHint(key, null); the callback via
  // window.localStorage.removeItem(key).
  return (
    new RegExp(`storeHint\\(\\s*["']${key}["']\\s*,\\s*null\\s*\\)`).test(
      source,
    ) ||
    new RegExp(`localStorage\\.removeItem\\(\\s*["']${key}["']\\s*\\)`).test(
      source,
    )
  );
}

function assertPurgeSet(name, source) {
  for (const key of LOCAL_KEYS) {
    assert.ok(clearsKey(source, key), `${name}: sign-in must purge ${key}`);
  }
  for (const prefix of ["fs-tracking-owner-", "fs-tracking-stop-"]) {
    assert.match(
      source,
      new RegExp(`startsWith\\(["']${prefix}["']\\)`),
      `${name}: sign-in must prefix-sweep ${prefix}*`,
    );
  }
  assert.match(
    source,
    /localStorage\.key\(i\)/,
    `${name}: tracking sweep must enumerate localStorage by index (collect-then-remove)`,
  );
  assert.match(
    source,
    /sessionStorage\.removeItem\(["']fareshare_commute_draft["']\)/,
    `${name}: sign-in must purge the sessionStorage commute draft`,
  );
  assert.match(
    source,
    /sessionStorage\.removeItem\(["']fs-scroll-positions["']\)/,
    `${name}: sign-in must purge fs-scroll-positions from sessionStorage`,
  );
  assert.match(
    source,
    /dispatchEvent\(new Event\(["']fareshare:purge-scroll-positions["']\)\)/,
    `${name}: sign-in must dispatch the scroll purge event so SmoothScroll cannot re-persist old route keys`,
  );
  // Unconditional: never gate the purge on the stored identity hint.
  assert.doesNotMatch(
    source,
    /getItem\(["']fareshare_user_id["']\)/,
    `${name}: purge must not be conditioned on the stored fareshare_user_id hint`,
  );
}

test("email sign-in/sign-up purges previous-account keys before writing the new hint", () => {
  assertPurgeSet("AuthClient", authClient);
  // Email completion also drops any stale saved Google destination;
  // its own destination arrives via the redirectTo prop.
  assert.ok(
    clearsKey(authClient, "fareshare_auth_redirect"),
    "AuthClient: sign-in must purge stale fareshare_auth_redirect",
  );
  const purgeAt = authClient.indexOf('storeHint("fareshare_campus_id", null)');
  const writeAt = authClient.indexOf('storeHint("fareshare_user_id", userId)');
  assert.ok(purgeAt >= 0, "AuthClient: expected campus purge in submitAuth");
  assert.ok(writeAt >= 0, "AuthClient: expected user_id hint write");
  assert.ok(
    purgeAt < writeAt,
    "AuthClient: purge must run before the new user_id hint is written",
  );
});

test("Google callback success purges previous-account keys before writing the new hint", () => {
  assertPurgeSet("auth/callback", authCallback);
  // The success-path purge is a second full set alongside the
  // non-university rejection cleanup: each key cleared at least twice.
  for (const key of LOCAL_KEYS) {
    const clears = (
      authCallback.match(
        new RegExp(`localStorage\\.removeItem\\(\\s*["']${key}["']\\s*\\)`, "g"),
      ) ?? []
    ).length;
    assert.ok(
      clears >= 2,
      `auth/callback: ${key} cleared ${clears} time(s), expected rejection cleanup + sign-in purge`,
    );
  }
  const sweeps = (
    authCallback.match(/startsWith\("fs-tracking-owner-"\)/g) ?? []
  ).length;
  assert.ok(
    sweeps >= 2,
    `auth/callback: expected rejection + sign-in tracking sweeps, found ${sweeps}`,
  );
  const purgeAt = authCallback.lastIndexOf(
    'window.localStorage.removeItem("fareshare_campus_id")',
  );
  const writeAt = authCallback.indexOf(
    'window.localStorage.setItem("fareshare_user_id", user.id)',
  );
  assert.ok(writeAt >= 0, "auth/callback: expected user_id hint write");
  assert.ok(
    purgeAt >= 0 && purgeAt < writeAt,
    "auth/callback: sign-in purge must run before the new user_id hint is written",
  );
});

test("callback keeps fareshare_auth_redirect consume-after-success", () => {
  const clears = (
    authCallback.match(
      /localStorage\.removeItem\(["']fareshare_auth_redirect["']\)/g,
    ) ?? []
  ).length;
  assert.equal(
    clears,
    2,
    "auth/callback: auth_redirect cleared only by rejection cleanup and post-profile consume, never by the sign-in purge",
  );
  const profileAt = authCallback.indexOf('.from("user_profiles")');
  const consumeAt = authCallback.lastIndexOf(
    'window.localStorage.removeItem("fareshare_auth_redirect")',
  );
  assert.ok(profileAt >= 0 && consumeAt > profileAt,
    "auth/callback: saved destination must be consumed only after the profile read");
});

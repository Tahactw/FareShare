// Issue #1394: delivered push notifications survived sign-out /
// account switch. releasePushSubscription stops future pushes and
// the purge sites clear storage keys, but notifications the service
// worker already showed (public/sw.js showNotification, bodies with
// the student's name + destination) stayed in the tray / on the
// lock screen until tapped — zero getNotifications anywhere. Every
// purge site must also close delivered notifications, best-effort:
// sign-out sites reach the shared helper through
// releasePushSubscription, the two sign-in completion purges
// (#1366) call it directly. It must never block or fail the purge.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const push = read("src/lib/push.ts");
const sw = read("public/sw.js");
const authClient = read("src/app/auth/AuthClient.tsx");
const authCallback = read("src/app/auth/callback/page.tsx");
const onboarding = read("src/app/onboarding/page.tsx");
const profile = read("src/app/profile/page.tsx");

const count = (source, pattern) => (source.match(pattern) ?? []).length;
// Purge sites are anchored on the scroll-position purge dispatch:
// exactly the six full-purge sites (profile logout, onboarding x2,
// callback rejection + success, AuthClient sign-in).
const purgeSites = (source) =>
  count(source, /dispatchEvent\(new Event\("fareshare:purge-scroll-positions"\)\)/g);
const releaseCalls = (source) => count(source, /await releasePushSubscription\(\)/g);
const closeCalls = (source) => count(source, /closeDeliveredNotifications\(\)/g);

test("service worker still delivers via showNotification (the tray surface)", () => {
  assert.match(sw, /registration\.showNotification\(/);
});

test("helper closes every delivered notification, fire-and-forget", () => {
  const start = push.indexOf("export function closeDeliveredNotifications(): void {");
  assert.ok(start >= 0, "push.ts must export closeDeliveredNotifications(): void");
  const helper = push.slice(start, push.indexOf("\n}\n", start));
  assert.match(helper, /navigator\.serviceWorker\s*\n?\s*\.getRegistration\("\/"\)/);
  assert.match(helper, /reg\.getNotifications\(\)/);
  assert.match(helper, /notification\.close\(\)/);
  // Fire-and-forget with catch: never blocks or fails the purge.
  assert.match(helper, /void navigator\.serviceWorker/);
  assert.match(helper, /\.catch\(\(\) => \{/);
  // Not gated on pushSupported(): a delivered notification can
  // outlive the PushManager/Notification surface that created it.
  assert.doesNotMatch(helper, /pushSupported\(\)/);
  // getRegistration, never register: closing nothing must not
  // create a service worker on a device that never enabled push.
  assert.doesNotMatch(helper, /serviceWorker\.register\(/);
});

test("release closes delivered notifications before its early return", () => {
  const releaseAt = push.indexOf("export async function releasePushSubscription()");
  assert.ok(releaseAt >= 0);
  const body = push.slice(releaseAt, releaseAt + 800);
  const closeAt = body.indexOf("closeDeliveredNotifications();");
  const earlyReturnAt = body.indexOf("!pushSupported()) return true");
  assert.ok(closeAt >= 0, "release must close delivered notifications");
  assert.ok(
    earlyReturnAt > closeAt,
    "close must start before the pushSupported early return and the awaited release (profile hard-navigates after sign-out)",
  );
});

test("every purge site closes delivered notifications", () => {
  // Sign-out sites: coverage via releasePushSubscription.
  assert.equal(purgeSites(profile), 1, "profile: one purge site");
  assert.equal(releaseCalls(profile), 1, "profile logout releases (and so closes)");
  assert.equal(purgeSites(onboarding), 2, "onboarding: two purge sites");
  assert.equal(
    releaseCalls(onboarding),
    2,
    "both onboarding rejection paths release (and so close)",
  );
  // Callback: rejection via release, sign-in success direct.
  assert.equal(purgeSites(authCallback), 2, "callback: two purge sites");
  assert.equal(releaseCalls(authCallback), 1, "callback rejection releases");
  assert.equal(
    closeCalls(authCallback),
    1,
    "callback sign-in success closes directly",
  );
  // Email sign-in/sign-up completion: direct.
  assert.equal(purgeSites(authClient), 1, "AuthClient: one purge site");
  assert.equal(closeCalls(authClient), 1, "AuthClient sign-in closes directly");
  assert.match(
    authClient,
    /import \{ closeDeliveredNotifications \} from "@\/lib\/push";/,
  );
});

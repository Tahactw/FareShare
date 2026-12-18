// Regression coverage for issue #989: non-admins must never see the
// admin UI on /admin/verifications. Loading/denied render a skeleton
// only, guests are silently redirected to /auth, signed-in non-admins
// to /home, and the admin header/retry card can only appear after
// role_flags proves "admin" in the same load (fail closed).
// Static source scan only: no DOM, no network, no credentials.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcRoot = new URL("../src/", import.meta.url).pathname;
const page = readFileSync(
  join(srcRoot, "app/admin/verifications/page.tsx"),
  "utf8",
);
const layout = readFileSync(join(srcRoot, "app/admin/layout.tsx"), "utf8");

test("page starts in loading, never ready", () => {
  assert.match(page, /useState<Phase>\("loading"\)/);
});

test("loading/denied render skeleton only, before any admin DOM", () => {
  const skeleton = page.indexOf('if (phase === "loading" || phase === "denied")');
  assert.notEqual(skeleton, -1, "skeleton early return exists");
  // The skeleton branch returns before the admin header can render.
  const header = page.indexOf("مراجعة التوثيقات");
  assert.ok(skeleton < header, "skeleton return precedes admin header");
  const skeletonEnd = page.indexOf("\n  }\n\n  return (", skeleton);
  assert.notEqual(skeletonEnd, -1, "skeleton branch closes before main return");
  const skeletonBlock = page.slice(skeleton, skeletonEnd);
  assert.match(skeletonBlock, /role="status"/);
  assert.match(skeletonBlock, /fs-skel/);
  assert.doesNotMatch(skeletonBlock, /AdminDriverSubscriptions|AdminSafetyReports/);
  assert.doesNotMatch(skeletonBlock, /حاول تاني|لوحة الأدمن/);
});

test("denied silently redirects via router.replace", () => {
  assert.match(
    page,
    /if \(phase === "denied" && deniedHref\) router\.replace\(deniedHref\)/,
  );
});

test("guest is denied to /auth, signed-in non-admin to /home", () => {
  // No session user.
  assert.match(page, /if \(!userId\) \{[\s\S]*?return deny\("\/auth\?next=\/admin\/verifications"\);/);
  // Profile missing or role_flags without "admin".
  assert.match(page, /flags\.includes\("admin"\)/);
  assert.match(page, /if \(!profile \|\| !isAdmin\) \{[\s\S]*?return deny\("\/home"\);/);
});

test("failures before admin is proven fail closed, not an error card", () => {
  // Configured backend that cannot initialise: deny, never seed preview.
  assert.match(
    page,
    /if \(isBackendConfigured\(\)\) \{[\s\S]*?return deny\(userId \? "\/home" : "\/auth\?next=\/admin\/verifications"\);/,
  );
  // Catch path: unverified failures deny; the retry card (phase
  // "error") is reachable only after that deny returns.
  const denyInCatch = page.indexOf("if (!verifiedAdmin) {");
  const errorPhase = page.indexOf('setPhase("error")');
  assert.notEqual(denyInCatch, -1);
  assert.ok(denyInCatch < errorPhase, "unverified deny precedes error phase");
  assert.match(
    page.slice(denyInCatch, errorPhase),
    /return deny\(sawUser \? "\/home" : "\/auth\?next=\/admin\/verifications"\);/,
  );
});

test("ready phase is set only after admin verification in the load", () => {
  const verified = page.indexOf("verifiedAdmin = true;");
  const ready = page.lastIndexOf('setPhase("ready")');
  assert.notEqual(verified, -1);
  assert.ok(verified < ready, "verifiedAdmin set before queue renders ready");
});

test("no 'Sign in as Admin' prompt anywhere in the admin route", () => {
  assert.doesNotMatch(page, /Sign in as Admin/);
  assert.doesNotMatch(layout, /Sign in as Admin/);
});

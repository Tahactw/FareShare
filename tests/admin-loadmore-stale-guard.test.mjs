// Admin queue loadMore stale-commit guard (pr-watch 2026-12-20):
// all three admin queues' cursor-pagination loadMore() had no
// identity-epoch / sequence guard, unlike their load() siblings.
// Verifications page stays mounted across a cross-tab account
// switch, so a loadMore resolving after invalidation merged the
// previous admin's queue rows (names, university emails, vehicle
// plates) into the new identity's page. AdminSafetyReports filter
// tabs are not disabled during loadMore, so switching filter let a
// stale page merge old-status reports into the new filter view and
// overwrite hasMorePage. AdminDriverSubscriptions is unmounted by
// its parent on invalidation today, but its contract is safe
// wherever rendered. Each loadMore now captures epoch + a seq
// token, drops stale commits/errors, and only the current token
// clears loadingMore; invalidation (and the safety filter switch)
// bumps the seq. Verifications invalidation also clears queueQuery
// and olderThan24h, missing from its clear list.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = {
  verifications: readFileSync(
    new URL("../src/app/admin/verifications/page.tsx", import.meta.url),
    "utf8",
  ),
  safety: readFileSync(
    new URL("../src/components/AdminSafetyReports.tsx", import.meta.url),
    "utf8",
  ),
  subscriptions: readFileSync(
    new URL("../src/components/AdminDriverSubscriptions.tsx", import.meta.url),
    "utf8",
  ),
};

function loadMoreBody(src) {
  const at = src.indexOf("async function loadMore()");
  assert.notEqual(at, -1, "missing loadMore");
  const end = src.indexOf("\n  }", at);
  assert.notEqual(end, -1, "unterminated loadMore");
  return src.slice(at, end);
}

function invalidationBody(src) {
  const at = src.indexOf("useAuthIdentityInvalidation(() => {");
  assert.notEqual(at, -1, "missing invalidation callback");
  return src.slice(at, at + 1400);
}

for (const [name, src] of Object.entries(files)) {
  test(`${name} loadMore captures epoch + seq and drops stale commits`, () => {
    const body = loadMoreBody(src);
    assert.match(body, /const epoch = identityEpochRef\.current;/);
    assert.match(body, /const seq = \+\+loadMoreSeqRef\.current;/);
    assert.match(
      body,
      /const stale = \(\) =>\s*epoch !== identityEpochRef\.current \|\| seq !== loadMoreSeqRef\.current/,
    );
    // A stale page must return before any row merge.
    const mergeAt = body.search(/mergeQueueRows\(/);
    const guardAt = body.search(/if \(stale\(\)\) return;/);
    assert.notEqual(mergeAt, -1, "missing row merge");
    assert.notEqual(guardAt, -1, "missing stale early-return");
    assert.ok(guardAt < mergeAt, "stale guard must precede the merge");
    // Errors and the loading flag are token-owned too.
    assert.match(body, /if \(!stale\(\)\) set\w*Error\(/);
    assert.match(
      body,
      /if \(seq === loadMoreSeqRef\.current\) setLoadingMore\(false\);/,
    );
  });

  test(`${name} invalidation invalidates an in-flight loadMore`, () => {
    const body = invalidationBody(src);
    assert.match(body, /loadMoreSeqRef\.current \+= 1;/);
    assert.match(body, /setLoadingMore\(false\);/);
    assert.match(body, /setQueueQuery\(""\);/);
  });
}

test("safety loadMore treats a filter switch as stale", () => {
  const body = loadMoreBody(files.safety);
  assert.match(body, /const forFilter = filterRef\.current;/);
  assert.match(body, /filterRef\.current !== forFilter/);
  // hasMorePage is a commit too: guarded, not set right after fetch.
  assert.match(body, /if \(stale\(\)\) return;[\s\S]*?setHasMorePage\(/);
  // The filter switch itself bumps the seq and clears the flag the
  // stale finally no longer owns.
  const switchAt = files.safety.indexOf("filterRef.current = f.id;");
  assert.notEqual(switchAt, -1, "missing filter switch");
  const switchBody = files.safety.slice(switchAt, switchAt + 400);
  assert.match(switchBody, /loadMoreSeqRef\.current \+= 1;/);
  assert.match(switchBody, /setLoadingMore\(false\);/);
});

test("verifications invalidation clears the search query and SLA count", () => {
  const body = invalidationBody(files.verifications);
  assert.match(body, /setQueueQuery\(""\);/);
  assert.match(body, /setOlderThan24h\(null\);/);
});

// Driver refund-proof viewer identity guard (remy-work 2026-12-20):
// viewRefundProof was the only async handler in DriverSubscriptionCard
// that never captured identityEpochRef. A cross-tab account switch
// while the signed URL was fetching would open the previous driver's
// refund proof in a tab under the new account (shared device), and a
// fetch error would leak into the new account's card. Both sibling
// signed-URL openers (AdminDriverSubscriptions.viewProof, admin
// verifications document open) already guard with the epoch.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const card = readFileSync(
  new URL("../src/components/DriverSubscriptionCard.tsx", import.meta.url),
  "utf8",
);

function handlerBody(source, marker) {
  const at = source.indexOf(marker);
  assert.notEqual(at, -1, `missing ${marker}`);
  return source.slice(at, at + 2200);
}

test("viewRefundProof captures the identity epoch before opening", () => {
  const body = handlerBody(card, "async function viewRefundProof");
  const epochAt = body.indexOf("const epoch = identityEpochRef.current;");
  const openAt = body.indexOf('window.open("", "_blank")');
  assert.notEqual(epochAt, -1, "must capture identityEpochRef");
  assert.ok(epochAt < openAt, "epoch captured before the tab opens");
});

test("stale identity closes the tab instead of assigning the proof URL", () => {
  const body = handlerBody(card, "async function viewRefundProof");
  const awaitAt = body.indexOf("await getVerificationDownloadUrl");
  const staleAt = body.indexOf("if (stale())");
  const assignAt = body.indexOf("win.location.assign(url)");
  assert.notEqual(staleAt, -1, "must check stale() after the fetch");
  assert.ok(awaitAt < staleAt, "stale check runs after the signed-URL fetch");
  assert.ok(staleAt < assignAt, "stale check runs before assigning the URL");
  assert.match(body, /win\?\.close\(\)/);
});

test("fetch errors only surface to the same identity", () => {
  const body = handlerBody(card, "async function viewRefundProof");
  assert.match(body, /if \(!stale\(\)\) setError\(/);
});

test("double-click cannot spawn twin proof tabs", () => {
  const body = handlerBody(card, "async function viewRefundProof");
  const guardAt = body.indexOf(
    "if (viewingProofEpochRef.current === epoch) return;",
  );
  const openAt = body.indexOf('window.open("", "_blank")');
  assert.notEqual(guardAt, -1, "must guard concurrent views per identity");
  assert.ok(guardAt < openAt, "guard runs before the tab opens");
  assert.match(
    body,
    /if \(viewingProofEpochRef\.current === epoch\) \{\s*viewingProofEpochRef\.current = null;/,
  );
});

test("every signed-URL opener in src guards the identity epoch", () => {
  const sites = [
    "../src/components/DriverSubscriptionCard.tsx",
    "../src/components/AdminDriverSubscriptions.tsx",
    "../src/app/admin/verifications/page.tsx",
  ];
  for (const rel of sites) {
    const text = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.ok(
      text.includes("identityEpochRef.current"),
      `${rel} opens signed URLs without an identity epoch`,
    );
  }
});

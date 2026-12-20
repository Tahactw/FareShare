// Admin signed-document twin-tab guard (remy-work 2026-12-20):
// DriverSubscriptionCard.viewRefundProof got a per-identity in-flight
// guard earlier today so a double-click cannot spawn twin tabs (and
// twin 5-minute signed URLs) for a sensitive document. Its two admin
// siblings never did: AdminDriverSubscriptions.viewProof (InstaPay
// proof screenshots) and the admin verifications document button
// (student ID / vehicle documents) fetch with no in-flight guard and
// their buttons are not disabled during the fetch (the verifications
// button is disabled only by review busyId, which the document
// handler never sets), so a double-tap opened two tabs and minted
// two signed URLs for the most sensitive documents in the app.
// Gemini (API CLI flash-lite) GO-WITH-CHANGES: key the guard by the
// entity being viewed so opening a different row's document is never
// blocked by another row's in-flight fetch.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const subscriptions = readFileSync(
  new URL("../src/components/AdminDriverSubscriptions.tsx", import.meta.url),
  "utf8",
);
const verifications = readFileSync(
  new URL("../src/app/admin/verifications/page.tsx", import.meta.url),
  "utf8",
);

function sliceFrom(source, marker, length = 2600) {
  const at = source.indexOf(marker);
  assert.notEqual(at, -1, `missing ${marker}`);
  return source.slice(at, at + length);
}

test("viewProof guards concurrent views of the same proof per identity", () => {
  const body = sliceFrom(subscriptions, "async function viewProof");
  const guardAt = body.indexOf("if (viewingProofKeysRef.current.has(viewKey)) return;");
  const openAt = body.indexOf('window.open("", "_blank")');
  assert.notEqual(guardAt, -1, "must guard concurrent views of the same proof");
  assert.ok(guardAt < openAt, "guard runs before the tab opens");
  // Keyed by epoch + row + proof key: a different row (or the same
  // row's other proof) is never blocked, and a stale identity's
  // finally cannot clear the new identity's guard.
  assert.match(body, /const viewKey = `\$\{epoch\}:\$\{row\.id\}:\$\{proofKey\}`;/);
  assert.match(body, /viewingProofKeysRef\.current\.add\(viewKey\);/);
  assert.match(
    body,
    /finally \{\s*viewingProofKeysRef\.current\.delete\(viewKey\);/,
  );
});

function verificationsDocumentHandler() {
  // The document button's aria-label sits right after its handler;
  // slice backwards from it (review() also captures the epoch).
  const labelAt = verifications.indexOf('aria-label="عرض المستند في تاب جديدة"');
  assert.notEqual(labelAt, -1, "missing document button");
  return verifications.slice(Math.max(0, labelAt - 3400), labelAt);
}

test("verifications document open guards concurrent views per identity", () => {
  const body = verificationsDocumentHandler();
  const guardAt = body.indexOf(
    "if (viewingDocumentKeysRef.current.has(viewKey)) return;",
  );
  const openAt = body.indexOf('window.open("", "_blank")');
  assert.notEqual(guardAt, -1, "must guard concurrent views of the same document");
  assert.ok(guardAt < openAt, "guard runs before the tab opens");
  assert.match(body, /const viewKey = `\$\{epoch\}:\$\{item\.id\}`;/);
  assert.match(body, /viewingDocumentKeysRef\.current\.add\(viewKey\);/);
  assert.match(
    body,
    /finally \{\s*viewingDocumentKeysRef\.current\.delete\(viewKey\);/,
  );
});

test("both admin openers keep the identity-epoch stale check", () => {
  for (const [name, body] of [
    ["subscriptions", sliceFrom(subscriptions, "async function viewProof", 3400)],
    ["verifications", verificationsDocumentHandler()],
  ]) {
    const awaitAt = body.indexOf("await getVerificationDownloadUrl");
    const staleAt = body.indexOf("if (stale())");
    assert.notEqual(staleAt, -1, `${name} must check stale() after the fetch`);
    assert.ok(awaitAt < staleAt, `${name} stale check runs after the fetch`);
  }
});

// Refund destination pin: the admin sends the InstaPay refund
// out-of-band to the number on the card, then marks it sent. The
// driver may correct that number while cancel_requested (the edit
// exists because the original may be a typo), so mark-sent must pin
// the exact destination the card showed — mirroring review()'s
// proof_s3_key pin — or a correction landing in the send window
// closes the row recording the NEW number as paid while the money
// went to the old one. The silent queue refresh must likewise not
// swap the destination under a started close-out (typed reference /
// chosen proof file), or the pin would compare against a number the
// admin never sent to.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(
  new URL("../src/components/AdminDriverSubscriptions.tsx", import.meta.url),
  "utf8",
);

test("markRefundSent pins the displayed refund destination", () => {
  const start = src.indexOf("async function markRefundSent");
  assert.ok(start >= 0, "markRefundSent exists");
  const body = src.slice(start, src.indexOf("function refundProofForm", start));
  assert.match(
    body,
    /\.eq\("refund_instapay", row\.refund_instapay\)/,
    "non-null destination pinned with eq",
  );
  assert.match(
    body,
    /\.is\("refund_instapay", null\)/,
    "null destination pinned with is (eq never matches NULL)",
  );
});

test("silent refresh cannot swap a pinned refund destination", () => {
  assert.match(
    src,
    /refundDestinationPinsRef/,
    "destination pins tracked in a ref",
  );
  // The merge restores the pinned destination over fresh rows.
  assert.match(
    src,
    /refund_instapay: refundDestinationPinsRef\.current\.get\(/,
    "merged rows restore the pinned destination",
  );
  // Pins are captured when the close-out starts (reference typed or
  // proof file chosen), not at click time.
  assert.ok(
    (src.match(/pinRefundDestination\(row\)/g) ?? []).length >= 2,
    "pin captured from both close-out inputs",
  );
  // Pins die with the identity and after the decision resolves.
  assert.match(src, /refundDestinationPinsRef\.current\.clear\(\)/);
  assert.match(src, /refundDestinationPinsRef\.current\.delete\(row\.id\)/);
});

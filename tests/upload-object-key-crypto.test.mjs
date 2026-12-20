// Private upload object keys (student ID, driver licence,
// subscription/refund payment proofs, avatars) were minted with an
// 8-char Math.random suffix (~41 predictable bits). The unguessable
// part must come from the shared WebCrypto helper (16 bytes hex =
// 128 bits), mirroring boarding-pin.ts; Math.random may only remain
// as the no-WebCrypto fallback inside that helper.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const upload = readFileSync(path.join(root, "src/lib/upload.ts"), "utf8");

test("helper uses WebCrypto 16-byte hex suffix", () => {
  assert.match(upload, /function randomObjectSuffix\(\)/);
  assert.match(upload, /new Uint8Array\(16\)/);
  assert.match(upload, /cryptoObj\.getRandomValues\(buf\)/);
  assert.match(upload, /b\.toString\(16\)\.padStart\(2, "0"\)/);
});

test("Math.random only inside the helper fallback", () => {
  assert.equal(upload.match(/Math\.random\(/g)?.length, 1);
  const helperStart = upload.indexOf("function randomObjectSuffix()");
  const helperEnd = upload.indexOf("\n}", helperStart);
  const randomAt = upload.indexOf("Math.random(");
  assert.ok(randomAt > helperStart && randomAt < helperEnd);
});

test("both key-mint sites use the helper, owner prefixes unchanged", () => {
  assert.match(
    upload,
    /`verifications\/\$\{userId\}\/\$\{kind\}-\$\{Date\.now\(\)\}-\$\{randomObjectSuffix\(\)\}\.\$\{ext\}`/,
  );
  assert.match(
    upload,
    /`avatars\/\$\{userId\}\/avatar-\$\{Date\.now\(\)\}-\$\{randomObjectSuffix\(\)\}\.\$\{ext\}`/,
  );
});

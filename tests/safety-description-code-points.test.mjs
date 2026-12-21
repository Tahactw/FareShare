// Regression (remy-work 2026-12-21): the safety description min
// check counted UTF-16 units (cleanDescription.length < 10) while
// the DB guard counts code points (char_length(btrim(description))
// < 10, migration 20261218450000). A 5-emoji description is 10
// UTF-16 units but 5 code points: it passed the client, the DB
// rejected the insert, and the catch showed a misleading
// generic/session message — retrying the same text never worked.
// Same unit mismatch on the cap: textarea maxLength={2000} and the
// counter were UTF-16 while the DB cap is char_length <= 2000.
// Contract (#1511 pattern): min, cap and counter all count code
// points; onChange caps via capCodePoints (IME composition left
// alone, capped on composition end); no maxLength attribute.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const safety = read("src/app/safety/page.tsx");

test("safety description min counts code points, matching the DB guard", () => {
  assert.match(safety, /\[\.\.\.cleanDescription\]\.length < 10/);
  assert.doesNotMatch(safety, /cleanDescription\.length < 10/);
});

test("safety description cap is code points in onChange, no maxLength", () => {
  assert.match(safety, /capCodePoints\(event\.target\.value, 2000\)/);
  assert.doesNotMatch(safety, /maxLength=\{2000\}/);
});

test("safety description counter counts code points", () => {
  assert.match(safety, /\[\.\.\.description\]\.length\}\/2000/);
  assert.doesNotMatch(safety, /\{description\.length\}\/2000/);
});

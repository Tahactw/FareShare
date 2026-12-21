// Regression (pr-watch 2026-12-21, queued by remy-work 06:29): the
// lobby chat input capped the draft with maxLength={500}, which
// counts UTF-16 units, while the DB cap is char_length(body) <= 500
// code points (migration 20261209163000). A message of 300 emoji is
// 300 code points (valid per DB) but 600 UTF-16 units, so the input
// silently truncated it at 250 emoji — the draft could never reach
// the limit the DB actually allows. Same unit mismatch fixed on the
// safety description (#1539). Contract: onChange caps by code
// points via capCodePoints (IME composition left alone, capped on
// the composition-end change); no maxLength attribute.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");

test("lobby chat draft cap is code points in onChange, no maxLength", () => {
  assert.match(lobby, /capCodePoints\(event\.target\.value, 500\)/);
  assert.doesNotMatch(lobby, /maxLength=\{500\}/);
});

test("lobby chat draft cap leaves IME composition alone", () => {
  assert.match(lobby, /isComposing/);
});

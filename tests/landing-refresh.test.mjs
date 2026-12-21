import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const page = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
test("landing matches current home design language", () => {
  assert.match(page, /جامعة هليوبوليس ← البيت/);
  assert.match(page, /مروّح البيت؟ طريقك أسهل مع زمايلك/);
  assert.match(page, /عندك عربية؟ غطّي بنزينك/);
  assert.match(page, /خطوة واحدة واتجمعتوا/);
});
test("landing has no per-km pricing and keeps existing numbers", () => {
  assert.doesNotMatch(page, /للكيلو|4 EGP\/km|٤ ج\/كم/);
  assert.match(page, /٣٥ ج للكرسي كاش/);
  assert.match(page, /٢٠٠ ج\/شهر/);
  assert.match(page, /٠٪ عمولة/);
});
test("landing copy stays short (no long explanatory paragraphs)", () => {
  for (const m of page.matchAll(/a: "([^"]+)"/g)) assert.ok(m[1].length < 220, m[1]);
});

// Regression coverage for issue #1004: the helper under the Google
// button on /auth is one short 11px muted line (Slack/Notion-style
// auth microcopy), not the old long legalese paragraph that differed
// per mode. Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcRoot = new URL("../src/", import.meta.url).pathname;
const auth = readFileSync(join(srcRoot, "app/auth/AuthClient.tsx"), "utf8");

test("Google helper is the single 11px muted instant-activation line", () => {
  assert.match(
    auth,
    /<p className="mt-2\.5 text-center text-\[11px\] leading-\[1\.6\] text-\[var\(--fs-text-muted\)\]">\s*تفعيل فوري بعد اختيار الكلية والنوع — من غير رفع بطاقة طالب\s*<\/p>/,
  );
});

test("old per-mode legalese helper copy is gone", () => {
  assert.doesNotMatch(auth, /للحساب الجديد بحساب Google الجامعي/);
  assert.doesNotMatch(auth, /حالة تفعيلك الحالية هتفضل زي ما هي/);
});

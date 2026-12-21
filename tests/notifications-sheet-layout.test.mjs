// Regression coverage for #1527 (Taha 2026-12-21 05:50 EET «ضبط دول»):
// 1) The push-status banner inside the notifications sheet header was
//    clipped horizontally (long label, shrink-0 pill in the header
//    row). It is now a full-width row under the header with a short
//    visible label; the full explanation stays as aria-label.
// 2) The explanatory footer was hidden behind the bottom nav: the
//    sheet is rendered inside the header (z-40 stacking context), so
//    its z-[80] still painted under the bottom nav (z-50), and the
//    footer was a fixed shrink-0 block outside the scroll area. The
//    dialog now portals to document.body (true modal above the nav)
//    and the sheet max-height leaves the safe-area. The long
//    explanatory footer itself was then removed entirely per Taha
//    2026-12-21 06:29 EET «ايه كل الهري ده؟» (Gemini Flash Lite
//    ruling: delete it, and the conditional latest-50 line too).
//    Static source scan only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bell = readFileSync(
  new URL("../src/components/NotificationsBell.tsx", import.meta.url),
  "utf8",
);

test("push banner is a full-width row, not a header pill", () => {
  // Rendered after the header row closes, exactly once.
  const renders = bell.match(/<PushTogglePill \/>/g) ?? [];
  assert.equal(renders.length, 1);
  const headerClose = bell.indexOf('aria-label="اقفل"');
  const pillRender = bell.indexOf("<PushTogglePill />");
  assert.ok(headerClose !== -1 && pillRender > headerClose);
  // Full-width wrapping row with a 44px touch target.
  assert.match(
    bell,
    /mt-3 flex min-h-\[44px\] w-full shrink-0 items-center justify-center/,
  );
  assert.match(bell, /<span className="min-w-0 break-words">\{visibleLabel\}<\/span>/);
  // Short visible label; full text preserved as aria-label.
  assert.match(bell, /التنبيهات شغالة — دوس للإيقاف/);
  assert.match(bell, /aria-label=\{label\}/);
  assert.match(
    bell,
    /التنبيهات شغالة على الجهاز ده — دوس لإيقافها هنا بس/,
  );
});

test("sheet portals to body so the bottom nav cannot cover it", () => {
  assert.match(bell, /import \{ createPortal \} from "react-dom";/);
  assert.match(bell, /createPortal\(\s*<AnimatePresence>/);
  assert.match(bell, /document\.body,/);
  // SSR guard: no document access during prerender.
  assert.match(bell, /typeof document !== "undefined"/);
});

test("sheet height leaves safe-area and explanatory footer is gone", () => {
  assert.match(
    bell,
    /max-h-\[calc\(80svh-env\(safe-area-inset-bottom\)\)\]/,
  );
  assert.doesNotMatch(bell, /max-h-\[82svh\]/);
  // Taha 2026-12-21 «ايه كل الهري ده؟»: the long explanatory
  // paragraph and the conditional latest-50 line are removed
  // entirely (Gemini ruling), not shortened.
  assert.doesNotMatch(bell, /التنبيهات الفورية اختيارية/);
  assert.doesNotMatch(bell, /بنعرض أحدث ٥٠ إشعار/);
  assert.doesNotMatch(bell, /المقروءة بعد ٣٠ يوم/);
});

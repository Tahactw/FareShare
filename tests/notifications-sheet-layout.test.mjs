// Regression coverage for #1527 (Taha 2026-12-21 05:50 EET «ضبط دول»):
// 1) The push-status banner inside the notifications sheet header was
//    clipped horizontally (long label, shrink-0 pill in the header
//    row). It is now a full-width row under the header with a short
//    visible label; the full explanation stays as aria-label.
// 2) The explanatory footer was hidden behind the bottom nav: the
//    sheet is rendered inside the header (z-40 stacking context), so
//    its z-[80] still painted under the bottom nav (z-50), and the
//    footer was a fixed shrink-0 block outside the scroll area. The
//    dialog now portals to document.body (true modal above the nav),
//    the sheet max-height leaves the safe-area, and the footer lives
//    inside the scroll area. Static source scan only.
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

test("sheet height leaves safe-area and footer scrolls with content", () => {
  assert.match(
    bell,
    /max-h-\[calc\(80svh-env\(safe-area-inset-bottom\)\)\]/,
  );
  assert.doesNotMatch(bell, /max-h-\[82svh\]/);
  // Footer paragraph is inside the overflow-y-auto container: it
  // appears after the scroll container opens and before it closes,
  // and is no longer a fixed shrink-0 block.
  const scrollOpen = bell.indexOf("overflow-y-auto overscroll-contain");
  const footer = bell.indexOf("التنبيهات الفورية اختيارية");
  assert.ok(scrollOpen !== -1 && footer > scrollOpen);
  assert.doesNotMatch(
    bell,
    /<p className="mt-3 shrink-0 text-center text-\[11px\]/,
  );
  assert.match(bell, /pb-\[env\(safe-area-inset-bottom\)\] text-center/);
});

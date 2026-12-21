import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #1537: Taha-approved Gemini lobby design — compact pinned header
// (back + destination/status + share + SOS shield + overflow menu),
// meetup/seats strip with invite pill, full-height chat with docked
// composer. No stacked cards, no explainer copy.
const lobby = readFileSync("src/app/trips/[id]/lobby/ClientPage.tsx", "utf8");
const safety = readFileSync("src/components/TripSafetyActions.tsx", "utf8");
const share = readFileSync("src/components/ShareTripButton.tsx", "utf8");

test("compact header: back, destination, status, shield, menu", () => {
  assert.ok(lobby.includes('aria-label="رجوع للبحث"'));
  assert.ok(lobby.includes('id="lobby-heading"'));
  assert.ok(lobby.includes("{statusLabel}"));
  // #1552: no share icon in the header — it truncated the
  // destination/departure on Taha's phone; invite pill + empty-chat
  // CTA share instead.
  assert.ok(!lobby.includes('variant="icon"'));
  assert.ok(lobby.includes('trigger="header"'));
  assert.ok(lobby.includes('aria-label="خيارات الجروب"'));
  assert.ok(safety.includes('trigger?: "floating" | "header"'));
  assert.ok(safety.includes("<Shield"));
});

test("menu holds lock booking and leave, separated", () => {
  assert.ok(lobby.includes("lifecycleStep.label"));
  assert.ok(lobby.includes("'مغادرة الجروب'"));
  assert.ok(lobby.includes("border-t border-[var(--fs-border-subtle)]"));
  // Lock no longer renders as a huge standalone CTA while matching.
  assert.ok(lobby.includes("lifecycleStep && status !== 'matching'"));
});

test("meetup + seats strip with invite pill", () => {
  assert.ok(lobby.includes("التجمع: ${arabicDigits(meetup.name)}"));
  assert.ok(lobby.includes("'غيّر'"));
  assert.ok(lobby.includes('variant="pill" label="دعوة"'));
  assert.ok(lobby.includes("'متاح'"));
  assert.ok(share.includes('variant?: "full" | "pill" | "icon" | "cta"'));
});

test("full-height chat, docked composer, no explainer copy", () => {
  assert.ok(lobby.includes("flex min-h-0 flex-1 flex-col border-t"));
  // #1552: critical lobby dimensions are inline styles (a page
  // left open across a deploy keeps the old CSS chunk, so new
  // arbitrary classes do not exist for that user and the chat
  // collapsed). Inline min-height fills the shell scrollport and
  // -7rem margin cancels app-scroll pb-28: no void, composer
  // docked above the bottom nav.
  assert.ok(lobby.includes("calc(100svh - 3.5rem - 4rem - env(safe-area-inset-top) - env(safe-area-inset-bottom))"));
  assert.ok(lobby.includes("marginBottom: '-7rem'"));
  // #1557 (Taha 2026-12-21 «الرسايل بتظهر ورا الكلام ده كله»):
  // main height is EXACTLY the shell scrollport, the above-chat
  // zone scrolls on its own, and the composer is NOT sticky —
  // minHeight:320 + sticky bottom-0 pulled the composer up over
  // the messages and left a void under it on his phone.
  assert.ok(lobby.includes("height:\n          'calc(100svh"));
  assert.ok(lobby.includes('className="min-h-0 shrink overflow-y-auto"'));
  assert.ok(lobby.includes("style={{ minHeight: 0 }}")); // #1570: no floor pushing composer out
  assert.ok(!lobby.includes("style={{ minHeight: 320 }}"));
  assert.ok(!lobby.includes("sticky bottom-0"));
  // #1566 (Taha 2026-12-21 «خلي صفحة الرسايل اكبر» + «شوف ازاي
  // ممكن تنسقهم اكثر», Gemini flash-lite compact spec): quick
  // replies are ONE horizontal-scroll row (two wrapped rows ate
  // ~100px of chat), seats are 32px micro-avatars, the above-chat
  // zone was capped at 42% (#1566); #1570 fixed the header zone
  // outright and capped only the secondary cards at 28%.
  assert.ok(lobby.includes("flex flex-nowrap gap-1.5 overflow-x-auto"));
  assert.ok(!lobby.includes("mb-2 flex flex-wrap gap-1.5"));
  assert.ok(lobby.includes("maxHeight: '28%'"));
  assert.ok(!lobby.includes("maxHeight: '42%'"));
  // #1570: overscroll is 'none' everywhere in the lobby (contain
  // still let the shell scroller move the whole page on Taha's
  // phone); the shell scroller itself is locked while mounted.
  assert.ok(!lobby.includes("overscrollBehavior: 'contain'"));
  assert.ok(lobby.includes("overscrollBehavior: 'none'"));
  assert.ok(lobby.includes("h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full"));
  assert.ok(lobby.includes("overflow-y-auto px-4 py-3"));
  assert.ok(lobby.includes("'مستنيكوا'"));
  assert.ok(lobby.includes('placeholder="اكتب رسالة للجروب…"'));
  assert.ok(!lobby.includes("٥٠٠ حرف بالكتير"));
  assert.ok(!lobby.includes("الردود السريعة رسايل للجروب بس"));
  assert.ok(!lobby.includes("الحظر بيخفي رسايل الشخص"));
  assert.ok(lobby.includes("الجروب جاهز ليكم"));
  assert.ok(lobby.includes('label="ابعت لينك الجروب لزمايلك"'));
});

test("driver functions stay: tracking, family share card, PIN gateway", () => {
  assert.ok(lobby.includes("<TripLiveTracking"));
  assert.ok(lobby.includes("renderSos={false}"));
  assert.ok(lobby.includes("canShare={asText(tripRow.trip_mode) === 'driver_carpool'}"));
  assert.ok(lobby.includes("/meetup"));
});

test("member actions live in a bottom sheet from the seat (#1552)", () => {
  // Taha 2026-12-21: «هلي دول يظهروا لما واحد يدوس على الصورة او
  // الاسم بشكل حلو» — block/remove moved from the ugly text row
  // under the seats into a Gemini-spec bottom sheet opened by
  // tapping the member's avatar/name. Same handlers/permissions.
  assert.ok(lobby.includes("setMemberSheetId(slot.userId)"));
  assert.ok(lobby.includes("memberSheetSlot"));
  assert.ok(!lobby.includes("⋮ حظر"));
  assert.ok(lobby.includes("toggleBlock(memberSheetSlot.userId)"));
  assert.ok(lobby.includes("removeParticipant("));
  assert.ok(lobby.includes("createPortal("));
});

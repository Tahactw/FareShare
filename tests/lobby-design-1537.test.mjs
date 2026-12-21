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

test("compact header: back, destination, status, share, shield, menu", () => {
  assert.ok(lobby.includes('aria-label="رجوع للبحث"'));
  assert.ok(lobby.includes('id="lobby-heading"'));
  assert.ok(lobby.includes("{statusLabel}"));
  assert.ok(lobby.includes('variant="icon"'));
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
  assert.ok(lobby.includes("flex min-h-[320px] flex-1 flex-col"));
  assert.ok(lobby.includes("overflow-y-auto px-4 py-4"));
  assert.ok(lobby.includes("sticky bottom-0"));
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

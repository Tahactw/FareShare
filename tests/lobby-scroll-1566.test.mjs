import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #1566 (Taha 2026-12-21 «خلي صفحة الرسايل اكبر مش باين منها
// حاجة» + scroll moving the layout): messages area bigger,
// header/meetup/seats compressed and FIXED, quick replies one
// row, only the messages scroll, no scroll chaining.
const lobby = readFileSync("src/app/trips/[id]/lobby/ClientPage.tsx", "utf8");

test("header/meetup/seats fixed, secondary cards capped", () => {
  assert.ok(lobby.includes('<div className="shrink-0">'));
  assert.ok(!lobby.includes('className="min-h-0 shrink overflow-y-auto"'));
  assert.ok(lobby.includes("maxHeight: '26svh', overscrollBehavior: 'contain'"));
});

test("only messages scroll, no chaining to the page", () => {
  assert.ok(lobby.includes("overscrollBehavior: 'contain',\n      }}")); // main
  assert.ok(lobby.includes('id="lobby-chat-messages" ref={chatScrollRef} style={{ overscrollBehavior: \'contain\' }}'));
  assert.ok(lobby.includes("overflow: 'hidden'"));
});

test("compressed header/meetup/seats, one-row quick replies", () => {
  assert.ok(lobby.includes('className="flex items-center gap-2 px-3 pb-1.5 pt-2"'));
  assert.ok(lobby.includes("px-4 py-2\"")); // seats strip
  assert.ok(lobby.includes("flex h-9 w-9 shrink-0"));
  assert.ok(lobby.includes("mb-1.5 flex flex-nowrap gap-1.5 overflow-x-auto"));
  assert.ok(!lobby.includes("mb-2 flex flex-wrap gap-1.5"));
});

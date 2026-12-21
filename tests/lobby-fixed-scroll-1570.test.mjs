// Regression (#1570, Taha 2026-12-21 «انا عايز التطبيق ثابت
// الكمبوزر وكل حاجة المفروض تكون ثابته تكون ثابته»): after #1567
// scrolling still moved the whole lobby on his phone. The lobby
// column is exactly the shell scrollport height, but #app-scroll
// (pb-28) plus browser-chrome/safe-area rounding left it a few
// scrollable pixels, so any drag outside the messages moved the
// header, seats and composer. Contract: while the lobby is
// mounted the shell scroller is locked (overflow hidden,
// overscroll none, scrollTop reset, restored on unmount) and
// only #lobby-chat-messages scrolls.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lobby = readFileSync(
  path.join(root, "src/app/trips/[id]/lobby/ClientPage.tsx"),
  "utf8",
);

test("lobby locks the shell scroller while mounted", () => {
  assert.match(lobby, /getElementById\('app-scroll'\)/);
  assert.match(lobby, /scroller\.style\.overflowY = 'hidden'/);
  assert.match(lobby, /scroller\.style\.overscrollBehavior = 'none'/);
  assert.match(lobby, /scroller\.scrollTop = 0/);
  assert.match(lobby, /scroller\.style\.overflowY = prev\.overflowY/);
});

test("only the messages scroll, with no overscroll chaining", () => {
  assert.match(
    lobby,
    /id="lobby-chat-messages"[^>]*overscrollBehavior: 'none', touchAction: 'pan-y'/,
  );
  assert.doesNotMatch(lobby, /overscrollBehavior: 'contain'/);
});

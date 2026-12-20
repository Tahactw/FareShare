// #1464: SOS stays present/findable but quiet — small floating
// circular button above the bottom nav, not a full-width red bar.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../src/components/TripSafetyActions.tsx", import.meta.url), "utf8");
test("SOS is a quiet floating circular button above bottom nav", () => {
  assert.ok(src.includes('aria-label="طوارئ SOS"'));
  assert.ok(src.includes("fixed bottom-[calc(4rem+env(safe-area-inset-bottom)+0.75rem)]"));
  assert.ok(src.includes("h-12 w-12"));
  assert.ok(src.includes("rounded-full"));
  assert.ok(!src.includes("طوارئ SOS\n        </button>"), "no full-width SOS bar label");
  assert.ok(src.includes("أيوه، ابعت SOS"), "confirmation unchanged");
  assert.ok(src.includes("send_trip_sos"), "functionality untouched");
});

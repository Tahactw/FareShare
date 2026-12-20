// Issue #1464 (Taha 2026-12-20): the SOS entry on the group/trip
// page stays present and findable, but quiet — a compact side pill,
// not a solid-red traffic-light in the middle of the page (on
// student groups it was a full-width danger banner). The confirm
// panel it opens stays prominent so a real emergency is still two
// clear taps, with 122 one tap away.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const actions = readFileSync(
  path.join(root, "src/components/TripSafetyActions.tsx"),
  "utf8",
);

test("SOS entry is a quiet side pill, still labelled and tappable", () => {
  const entryStart = actions.indexOf('aria-label="طوارئ SOS"');
  assert.ok(entryStart > -1, "SOS entry button missing");
  const entry = actions.slice(entryStart, actions.indexOf("</button>", entryStart));
  // Findable: same label, real tap target, never squeezed or wrapped.
  assert.ok(entry.includes("طوارئ SOS"));
  assert.ok(entry.includes("min-h-[44px]"));
  assert.ok(entry.includes("shrink-0"));
  assert.ok(entry.includes("whitespace-nowrap"));
  // Quiet: calm surface + subtle danger tint, not the solid banner.
  assert.ok(!entry.includes("bg-[var(--fs-danger)]"));
  assert.ok(!entry.includes("min-h-[52px]"));
  assert.ok(entry.includes("rounded-full"));
  assert.ok(entry.includes("border-[var(--fs-danger-border)]"));
  // Side placement: the row ends at the side; share flexes instead.
  assert.ok(actions.includes("flex items-center justify-end gap-3"));
  assert.ok(actions.includes("min-w-0 flex-1"));
  // No full-width SOS grid remains for student groups.
  assert.ok(!actions.includes("grid grid-cols-1 gap-3"));
});

test("SOS confirm panel stays prominent with 122 one tap away", () => {
  assert.ok(actions.includes("أيوه، ابعت SOS"));
  assert.ok(actions.includes("bg-[var(--fs-danger)]"));
  assert.ok((actions.match(/href="tel:122"/g) ?? []).length >= 2);
  assert.ok(actions.includes('db.rpc("send_trip_sos"'));
});

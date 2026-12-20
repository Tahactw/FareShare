import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Client-side navigation from /matches?intent=A to ?intent=B
// (back/forward between two searches, a fresh search link) reuses
// the same component instance in the App Router, so every useState
// carries over: the selected-trip sonar sheet, the one-tap switch
// offer (holding intent A's match), the reserving flag and the
// driver-offer form (seats/price/error) — while loadMatches already
// targets intent B. The page therefore keys MatchesContent by the
// intent id, forcing a full remount per intent — the same scoping
// the trip pages got in #1470.
test("matches page remounts per intent id", () => {
  const source = readFileSync(
    new URL("../src/app/matches/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /function MatchesKeyed\(\) \{[\s\S]*?searchParams\.get\('intent'\)[\s\S]*?<MatchesContent key=\{intentId\} \/>/,
    "MatchesKeyed keys MatchesContent by intentId",
  );
  assert.match(
    source,
    /<MatchesKeyed \/>/,
    "page renders the keyed wrapper inside Suspense",
  );
  assert.doesNotMatch(
    source,
    /<MatchesContent \/>/,
    "MatchesContent is never rendered unkeyed",
  );
});

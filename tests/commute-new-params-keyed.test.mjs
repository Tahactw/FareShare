import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Same-route client navigation between /commute/new variants reuses
// the component instance in the App Router, and the inner page reads
// mode/dest/meetup only in its mount effect — so a verified driver
// on plain /commute/new tapping the header create link
// (?mode=drive, visible on the page itself) kept the rider_split
// form under a drive URL, and back/forward between repeat-prefill
// variants kept a stale destination/meetup. The wrapper therefore
// keys the inner page by the normalized URL params, forcing a
// remount when any of them changes; interactions on the same URL
// never touch the params, so in-progress edits are unaffected.
test("commute/new remounts per URL mode + dest + meetup", () => {
  const source = readFileSync(
    new URL("../src/app/commute/new/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /const modeKey = searchParams\.get\('mode'\) === 'drive' \? 'drive' : '';/,
    "mode is normalized to drive vs empty",
  );
  assert.match(
    source,
    /<NewCommutePageInner key=\{`\$\{modeKey\}\|\$\{destKey\}\|\$\{meetupKey\}`\} \/>/,
    "inner page is keyed by mode + dest + meetup",
  );
  assert.match(
    source,
    /<Suspense fallback=\{<CommuteNewLoading \/>\}>/,
    "useSearchParams sits behind the route skeleton fallback",
  );
  // The seeds the key protects must stay mount-only reads.
  assert.match(source, /params\.get\('mode'\) === 'drive'/);
  assert.match(source, /destParam: params\.get\('dest'\)/);
});

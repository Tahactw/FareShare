import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Same-route client navigation between /safety variants (header/
// footer plain /safety from ?trip_id=<id> or ?type=data_request,
// browser back/forward between two variants) reuses the component
// instance in the App Router, and the page reads trip_id/type only
// on mount — so the form kept trip A's linked tripId, category and
// typed description under a clean or trip-B URL, and a report could
// be filed against the wrong trip. The wrapper keys the inner page
// by validated trip_id + type, forcing a fresh form per URL
// identity. Same stale-state class as the trip-pages (#1470),
// matches (#1476) and auth (#1478) keyed remounts.
const source = readFileSync(
  new URL("../src/app/safety/page.tsx", import.meta.url),
  "utf8",
);

test("safety page remounts per URL trip_id + type", () => {
  assert.match(
    source,
    /function SafetyKeyed\(\) \{[\s\S]*?useSearchParams\(\)[\s\S]*?validTripIdParam\(searchParams\.get\("trip_id"\)\)[\s\S]*?searchParams\.get\("type"\)[\s\S]*?<SafetyPageInner key=\{`\$\{tripKey\}\|\$\{typeKey\}`\} \/>/,
    "wrapper keys Inner by validated trip_id and type",
  );
  assert.match(
    source,
    /function SafetyPageInner\(\) \{/,
    "stateful page is the keyed Inner component",
  );
  assert.doesNotMatch(
    source,
    /export default function SafetyPageInner/,
    "Inner is not exported directly",
  );
  assert.match(
    source,
    /export default function SafetyPage\(\) \{[\s\S]*?<Suspense[\s\S]*?<SafetyKeyed \/>[\s\S]*?<\/Suspense>/,
    "default export wraps the keyed page in Suspense (useSearchParams)",
  );
});

test("inner page still reads trip/type params on mount (reason for key)", () => {
  assert.match(
    source,
    /const linkedTrip = validTripIdParam\(params\.get\("trip_id"\)\);/,
    "mount load links the report to the URL trip",
  );
  assert.match(
    source,
    /const typeParam = params\.get\("type"\);/,
    "mount load preselects the URL category",
  );
});

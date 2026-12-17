// Regression coverage for unified empty states (#945): core empty
// screens must lead to a next step, never a text-only dead end.
// Source-scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("EmptyState requires a primary action with a 44px+ target", () => {
  const src = read("src/components/EmptyState.tsx");
  assert.match(src, /primaryAction: EmptyStateAction/);
  assert.match(src, /min-h-\[52px\]/);
  assert.match(src, /min-h-\[44px\]/);
  // Appearance motion comes from fs-pop-in, which is gated behind
  // prefers-reduced-motion: no-preference in globals.css.
  assert.match(src, /fs-pop-in/);
});

test("My Trips empty state leads to exploring and creating", () => {
  const src = read("src/app/trips/mine/page.tsx");
  const empty = src.slice(src.indexOf(") : trips.length === 0"));
  assert.match(empty, /<EmptyState/);
  assert.match(empty, /href: "\/home"/);
  assert.match(empty, /href: "\/commute\/new"/);
  // The honest 200 limit stays mentioned.
  assert.match(empty, /٢٠٠/);
});

test("My Trips filter-empty state can be exited in one tap", () => {
  const src = read("src/app/trips/mine/page.tsx");
  const filterEmpty = src.slice(src.indexOf("visibleTrips.length === 0"));
  assert.match(filterEmpty, /<EmptyState/);
  assert.match(filterEmpty, /setRoleFilter\("all"\)/);
  assert.match(filterEmpty, /setTimeFilter\("upcoming"\)/);
  assert.match(filterEmpty, /setTimeFilter\("past"\)/);
});

test("notifications empty state has a next step in both cases", () => {
  const src = read("src/components/NotificationsBell.tsx");
  const empty = src.slice(src.indexOf("rows.length === 0"));
  assert.match(empty, /<EmptyState/);
  // Genuinely empty: go explore. Unread anomaly: refresh in place.
  assert.match(empty, /href: "\/home"/);
  assert.match(empty, /void load\(\)/);
});

test("loading and error states stay distinct from empty", () => {
  const trips = read("src/app/trips/mine/page.tsx");
  assert.ok(trips.indexOf("loading ?") < trips.indexOf(") : trips.length === 0"));
  assert.ok(trips.indexOf("loadError ?") < trips.indexOf(") : trips.length === 0"));
  const bell = read("src/components/NotificationsBell.tsx");
  assert.ok(bell.indexOf("rows === null") < bell.indexOf("rows.length === 0"));
});

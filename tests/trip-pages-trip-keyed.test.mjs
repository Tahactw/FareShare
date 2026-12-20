import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Client-side navigation from trip A's lobby/meetup/summary to trip
// B's same page (notification click, back/forward) reuses the same
// component instance in the App Router, so every useState carries
// over: lobby chat draft + optimistic messages + leave/lifecycle
// two-tap armed state, meetup PIN entry + armed lifecycle, summary
// rating + dispute reason. Worse, until B loads (or if B's load
// fails) A's trip/participants/messages render under B's URL while
// the action handlers already target routeId B, and an in-flight A
// fetch can resolve after the navigation and commit A data (the
// identity epoch does not change). Each page therefore keys its
// inner component by the resolved trip id, forcing a full remount
// per trip — the same scoping TripSafetyActions got at its call
// sites.
const PAGES = [
  ["lobby", "TripLobbyPage"],
  ["meetup", "MeetupPage"],
  ["summary", "TripSummaryPage"],
];

for (const [section, name] of PAGES) {
  test(`${section} page remounts per trip id`, () => {
    const source = readFileSync(
      new URL(
        `../src/app/trips/[id]/${section}/ClientPage.tsx`,
        import.meta.url,
      ),
      "utf8",
    );
    const wrapper = new RegExp(
      `export default function ${name}\\(\\) \\{[\\s\\S]*?` +
        `resolveTripId\\(params\\.id\\)[\\s\\S]*?` +
        `<${name}Inner key=\\{tripId\\} />`,
    );
    assert.match(source, wrapper, `${section} wrapper keys Inner by tripId`);
    assert.match(
      source,
      new RegExp(`function ${name}Inner\\(\\) \\{`),
      `${section} stateful page is the keyed Inner component`,
    );
    assert.doesNotMatch(
      source,
      new RegExp(`export default function ${name}Inner`),
      `${section} Inner is not exported directly`,
    );
  });
}

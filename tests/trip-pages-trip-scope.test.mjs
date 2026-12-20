// Trip page trip-scoping: lobby/meetup/summary are client components
// under /trips/[id]/*. Client-side navigation from trip A's page to
// trip B's same page (notification tap, back/forward) reuses the
// component instance with new params — no key anywhere above them —
// so page-level useState survived the trip change: lobby chat draft,
// leave/lifecycle arming and roster, meetup typed PIN + creatorPin,
// summary rating/dispute reason/waive confirm all rendered (and could
// be submitted) inside the other trip. Identity change cleared state;
// trip change did not. Contract: each default export is a thin
// wrapper that keys the existing page component by the resolved trip
// id, so a trip change fully remounts trip-scoped state (the
// TripSafetyActions key={tripId} pattern, one level up). The inner
// component keeps its own empty/invalid-id and preview handling.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pages = [
  {
    name: "lobby",
    file: "../src/app/trips/[id]/lobby/ClientPage.tsx",
    wrapper: "TripLobbyPage",
    inner: "TripLobbyPageInner",
  },
  {
    name: "meetup",
    file: "../src/app/trips/[id]/meetup/ClientPage.tsx",
    wrapper: "MeetupPage",
    inner: "MeetupPageInner",
  },
  {
    name: "summary",
    file: "../src/app/trips/[id]/summary/ClientPage.tsx",
    wrapper: "TripSummaryPage",
    inner: "TripSummaryPageInner",
  },
];

for (const { name, file, wrapper, inner } of pages) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");

  test(`${name}: default export keys the page by resolved trip id`, () => {
    const wrapperAt = source.indexOf(`export default function ${wrapper}()`);
    assert.ok(wrapperAt !== -1, `${wrapper} wrapper must exist`);
    const wrapperBlock = source.slice(wrapperAt, wrapperAt + 700);
    assert.match(wrapperBlock, /useParams</);
    assert.match(wrapperBlock, /resolveTripId\(params\.id\)/);
    assert.ok(
      wrapperBlock.includes(`<${inner} key={tripId} />`),
      `wrapper must render <${inner} key={tripId} />`,
    );
  });

  test(`${name}: inner component holds the page state, unexported`, () => {
    assert.ok(
      source.includes(`function ${inner}()`),
      `${inner} must exist`,
    );
    assert.ok(
      !source.includes(`export default function ${inner}`),
      "inner must not be the default export (state would survive)",
    );
    // The state that leaked across trips still lives in the inner.
    const innerAt = source.indexOf(`function ${inner}()`);
    assert.ok(source.indexOf("useState", innerAt) !== -1);
  });
}

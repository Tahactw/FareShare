// Regression coverage for the share/invite trip link (issue #829).
// Pure client logic only: no network, no production data. The
// invariants under test are the privacy ones — the shared text can
// carry destination + departure window + canonical lobby link and
// nothing else — plus joinable gating mirroring reserve_trip_seat
// (matching only; locked has closed booking) and the
// share -> clipboard -> legacy fallback chain.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildTripSharePayload,
  isTripShareable,
  shareTripInvite,
  tripShareUnavailableReason,
} from "../src/lib/trip-share.ts";

const NOW = Date.parse("2026-12-17T20:00:00.000Z"); // 22:00 Cairo
const iso = (ms) => new Date(ms).toISOString();

function input(overrides = {}) {
  return {
    tripId: "trip-123",
    destinationLabel: "مدينة نصر — الحي السابع",
    departureWindowStart: iso(NOW + 60 * 60 * 1000),
    departureWindowEnd: iso(NOW + 90 * 60 * 1000),
    status: "matching",
    seatsAvailable: 2,
    ...overrides,
  };
}

test("shareable only while reserve_trip_seat would accept a join", () => {
  assert.equal(isTripShareable(input(), NOW), true);
  // locked = booking closed; the RPC rejects it, so no invite.
  for (const status of [
    "locked",
    "boarding",
    "in_progress",
    "completed",
    "cancelled",
    "expired",
    "unknown-status",
    "",
    null,
    undefined,
  ]) {
    assert.equal(
      isTripShareable(input({ status }), NOW),
      false,
      `status ${status} must not be shareable`,
    );
  }
  assert.equal(isTripShareable(input({ seatsAvailable: 0 }), NOW), false);
  assert.equal(isTripShareable(input({ seatsAvailable: -1 }), NOW), false);
  assert.equal(isTripShareable(input({ seatsAvailable: null }), NOW), false);
  assert.equal(
    isTripShareable(input({ departureWindowEnd: iso(NOW - 1) }), NOW),
    false,
    "window already ended",
  );
  assert.equal(
    isTripShareable(input({ departureWindowEnd: iso(NOW) }), NOW),
    false,
    "window ending exactly now is over",
  );
  assert.equal(
    isTripShareable(input({ departureWindowEnd: "not-a-date" }), NOW),
    false,
  );
  assert.equal(
    isTripShareable(input({ departureWindowEnd: null }), NOW),
    false,
  );
});

test("unavailable reason is honest Egyptian Arabic with no cancel-trip copy", () => {
  assert.equal(tripShareUnavailableReason(input(), NOW), null);
  const cases = [
    input({ status: "locked" }),
    input({ status: "boarding" }),
    input({ status: "in_progress" }),
    input({ status: "completed" }),
    input({ status: "cancelled" }),
    input({ seatsAvailable: 0 }),
    input({ departureWindowEnd: iso(NOW - 1000) }),
  ];
  for (const c of cases) {
    const reason = tripShareUnavailableReason(c, NOW);
    assert.ok(reason, `expected a reason for ${c.status}`);
    assert.ok(!/إلغاء|اتلغت|ملغي/.test(reason), `no cancel copy: ${reason}`);
  }
  assert.match(
    tripShareUnavailableReason(input({ seatsAvailable: 0 }), NOW),
    /اكتملت/,
  );
  assert.match(
    tripShareUnavailableReason(
      input({ departureWindowEnd: iso(NOW - 1000) }),
      NOW,
    ),
    /عدى/,
  );
});

test("payload is destination + window + canonical lobby link only", () => {
  const payload = buildTripSharePayload(input());
  assert.equal(payload.url, "https://fare-share.me/trips/trip-123/lobby");
  assert.match(payload.text, /مدينة نصر — الحي السابع/);
  assert.match(payload.text, /جامعة هليوبوليس/);
  assert.match(payload.text, /التحرك/);
  assert.ok(payload.text.endsWith(payload.url));
  assert.ok(!/localhost|pages\.dev|preview/.test(payload.text));
});

test("member names, phones, coordinates and tracking cannot enter the text", () => {
  // Even if a caller hands the builder a whole trip row with extra
  // fields, only the closed field set is read.
  const payload = buildTripSharePayload({
    ...input(),
    creatorName: "كريم سامح",
    memberNames: ["مريم أحمد", "كريم سامح"],
    phone: "01001234567",
    creatorPhone: "+201001234567",
    destinationPoint: { lat: 30.04442, lng: 31.23571 },
    meetupLocation: "30.04442,31.23571",
    livePosition: { lat: 30.1, lng: 31.2 },
    shareToken: "secret-token",
    boardingPin: "4821",
  });
  for (const leak of [
    "كريم",
    "مريم",
    "01001234567",
    "30.04442",
    "31.23571",
    "secret-token",
    "4821",
  ]) {
    assert.ok(!payload.text.includes(leak), `leaked ${leak}`);
    assert.ok(!payload.url.includes(leak), `url leaked ${leak}`);
  }
});

test("a phone, link or coordinates typed into the destination label are stripped", () => {
  const payload = buildTripSharePayload(
    input({
      destinationLabel:
        "مدينة نصر كلمني 0100 123 4567 أو ٠١٠٠١٢٣٤٥٦٧ https://maps.example/30.04442,31.23571",
    }),
  );
  assert.match(payload.text, /مدينة نصر/);
  for (const leak of ["0100", "٠١٠٠", "maps.example", "30.04442"]) {
    assert.ok(!payload.text.includes(leak), `leaked ${leak}: ${payload.text}`);
  }
  // Short numbers that belong in an area name survive.
  const named = buildTripSharePayload(
    input({ destinationLabel: "التجمع الخامس — الحي ٧" }),
  );
  assert.match(named.text, /الحي ٧/);
});

test("separator-obfuscated phones, 3-decimal coordinates and handles are stripped", () => {
  // The digit-run rule used to allow only spaces/dashes between
  // digits, so dot/slash/underscore/parenthesis grouping walked the
  // whole phone into the public invite; 3-decimal coordinates
  // (~111 m) and email/InstaPay handles were never stripped at all.
  const cases = [
    ["مدينة نصر 0100.123.4567", ["0100", "123", "4567"]],
    ["مدينة نصر 0100/123/4567", ["0100", "123", "4567"]],
    ["مدينة نصر +20_100_123_4567", ["100", "123", "4567"]],
    ["مدينة نصر (0100)1234567", ["0100", "1234567"]],
    ["مدينة نصر ٠١٠٠.١٢٣.٤٥٦٧", ["٠١٠٠", "١٢٣", "٤٥٦٧"]],
    ["مدينة نصر ۰۱۰۰۱۲۳۴۵۶۷", ["۰۱۰۰"]],
    ["مدينة نصر ０１００１２３４５６７", ["０１００"]],
    ["مدينة نصر 0100\u200b1234567", ["0100", "1234567"]],
    ["مدينة نصر 30.044, 31.235", ["30.044", "31.235"]],
    ["مدينة نصر ahmed@instapay", ["ahmed@instapay", "instapay"]],
    ["مدينة نصر ahmed.m@hu.edu.eg", ["ahmed.m", "hu.edu.eg"]],
  ];
  for (const [label, leaks] of cases) {
    const payload = buildTripSharePayload(input({ destinationLabel: label }));
    assert.match(payload.text, /مدينة نصر/, label);
    // The invite URL itself carries the trip id (trip-123); leaks are
    // checked against the prose before it.
    const prose = payload.text.slice(0, payload.text.lastIndexOf("\n"));
    for (const leak of leaks) {
      assert.ok(!prose.includes(leak), `leaked ${leak}: ${payload.text}`);
    }
  }
  // Short area numbers with punctuation still survive.
  const named = buildTripSharePayload(
    input({ destinationLabel: "مدينة نصر — الحي ٧، بوابة 3" }),
  );
  assert.match(named.text, /الحي ٧/);
  assert.match(named.text, /بوابة 3/);
});

test("gender-restricted trips say so in the invite; open trips do not", () => {
  assert.match(
    buildTripSharePayload(input({ genderPolicy: "female_only" })).text,
    /للبنات بس/,
  );
  assert.match(
    buildTripSharePayload(input({ genderPolicy: "male_only" })).text,
    /للولاد بس/,
  );
  for (const genderPolicy of ["any", "mixed", null, undefined]) {
    assert.ok(
      !/للبنات بس|للولاد بس/.test(
        buildTripSharePayload(input({ genderPolicy })).text,
      ),
    );
  }
});

test("empty destination and missing trip id degrade honestly", () => {
  const payload = buildTripSharePayload(input({ destinationLabel: "  " }));
  assert.match(payload.text, /رحلة راجعة من جامعة هليوبوليس/);
  assert.equal(buildTripSharePayload(input({ tripId: "" })), null);
  assert.equal(buildTripSharePayload(input({ tripId: "   " })), null);
  const noWindow = buildTripSharePayload(
    input({ departureWindowStart: null, departureWindowEnd: null }),
  );
  assert.ok(!/التحرك/.test(noWindow.text));
  assert.ok(noWindow.text.endsWith(noWindow.url));
});

test("trip id is URL-encoded in the link", () => {
  const payload = buildTripSharePayload(input({ tripId: "a/b c" }));
  assert.equal(payload.url, "https://fare-share.me/trips/a%2Fb%20c/lobby");
});

const payload = buildTripSharePayload(input());

test("native share success reports shared and never copies", async () => {
  let copied = false;
  const outcome = await shareTripInvite(payload, {
    share: async () => {},
    clipboardWrite: async () => {
      copied = true;
    },
  });
  assert.equal(outcome, "shared");
  assert.equal(copied, false);
});

test("dismissing the share sheet is silent, not a copy and not an error", async () => {
  let copied = false;
  const outcome = await shareTripInvite(payload, {
    share: async () => {
      const error = new Error("dismissed");
      error.name = "AbortError";
      throw error;
    },
    clipboardWrite: async () => {
      copied = true;
    },
  });
  assert.equal(outcome, "aborted");
  assert.equal(copied, false);
});

test("share failure falls back to clipboard with the full invite text", async () => {
  let copiedText = null;
  const outcome = await shareTripInvite(payload, {
    share: async () => {
      throw new Error("share unavailable");
    },
    clipboardWrite: async (text) => {
      copiedText = text;
    },
  });
  assert.equal(outcome, "copied");
  assert.equal(copiedText, payload.text);
});

test("canShare=false skips the share sheet entirely", async () => {
  let shareCalled = false;
  const outcome = await shareTripInvite(payload, {
    share: async () => {
      shareCalled = true;
    },
    canShare: () => false,
    clipboardWrite: async () => {},
  });
  assert.equal(outcome, "copied");
  assert.equal(shareCalled, false);
});

test("no share API (in-app webview) copies; clipboard denial uses legacy copy", async () => {
  assert.equal(
    await shareTripInvite(payload, { clipboardWrite: async () => {} }),
    "copied",
  );
  assert.equal(
    await shareTripInvite(payload, {
      clipboardWrite: async () => {
        throw new Error("permission denied");
      },
      legacyCopy: () => true,
    }),
    "copied",
  );
});

test("every path failing reports failed so the link can be shown manually", async () => {
  assert.equal(await shareTripInvite(payload, {}), "failed");
  assert.equal(
    await shareTripInvite(payload, {
      share: async () => {
        throw new Error("nope");
      },
      clipboardWrite: async () => {
        throw new Error("denied");
      },
      legacyCopy: () => false,
    }),
    "failed",
  );
  assert.equal(
    await shareTripInvite(payload, {
      legacyCopy: () => {
        throw new Error("execCommand blocked");
      },
    }),
    "failed",
  );
});

test("share surfaces are wired: lobby, home sheet and my trips", () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const read = (rel) => readFileSync(path.join(root, rel), "utf8");
  const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");
  const home = read("src/app/home/HomeClient.tsx");
  const mine = read("src/app/trips/mine/page.tsx");
  for (const [name, source] of [
    ["lobby", lobby],
    ["home", home],
    ["mine", mine],
  ]) {
    assert.match(source, /ShareTripButton/, `${name} renders the share action`);
  }
  // #1552: header share icon removed (it truncated the destination
  // on Taha's phone); lobby sharing lives in the seats-strip invite
  // pill + empty-chat CTA.
  assert.match(lobby, /variant="pill" label="دعوة"/);
  assert.match(lobby, /label="ابعت لينك الجروب لزمايلك"/);
  // Guest arriving from a shared link gets a sign-in path back to
  // this lobby, not a dead end.
  assert.match(lobby, /auth\?mode=signin&redirect=/);
});

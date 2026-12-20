// Avatar signed URLs expire after 300s (src/lib/upload.ts
// SIGNED_URL_TTL_SECONDS); every surface that renders one must
// re-sign before expiry or the photo breaks mid-session with no
// recovery until reload. Lobby + profile already did; meetup
// (10s poll, long wait), the home sonar card, and the matches
// driver sheet signed once per key and never refreshed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const upload = read("src/lib/upload.ts");
const meetup = read("src/app/trips/[id]/meetup/ClientPage.tsx");
const home = read("src/app/home/HomeClient.tsx");
const matches = read("src/app/matches/page.tsx");
const lobby = read("src/app/trips/[id]/lobby/ClientPage.tsx");
const profile = read("src/app/profile/page.tsx");

test("refresh cadence stays ahead of the signed-URL TTL", () => {
  const ttl = Number(upload.match(/SIGNED_URL_TTL_SECONDS = (\d+)/)[1]);
  const refresh = Number(upload.match(/AVATAR_URL_REFRESH_MS = ([\d_]+)/)[1].replaceAll("_", ""));
  assert.ok(refresh < ttl * 1000, `${refresh}ms must precede ${ttl}s expiry`);
});

test("every getAvatarUrl surface re-signs on the refresh cadence", () => {
  for (const [name, src] of [
    ["meetup", meetup],
    ["home", home],
    ["matches", matches],
    ["lobby", lobby],
    ["profile", profile],
  ]) {
    assert.match(src, /getAvatarUrl\(/, name);
    assert.match(src, /AVATAR_URL_REFRESH_MS/, name);
  }
});

test("meetup poll re-signs a stale URL without blanking on refresh", () => {
  assert.match(meetup, /driverAvatarFetchedAtRef/);
  assert.match(meetup, /avatarNow - driverAvatarAttemptAtRef\.current >= 30_000/);
  // Blank only on key change, never on a same-key refresh.
  assert.match(meetup, /if \(avatarKeyChanged\) \{\s+driverAvatarFetchedAtRef\.current = 0;\s+setDriverAvatarUrl\(null\);/);
});

test("home card refresh is request-guarded and keyed by card id", () => {
  assert.match(home, /const cardTripId = cardTrip\?\.id \?\? null;/);
  assert.match(home, /\}, \[cardTripId, cardMembers\]\);/);
  assert.match(home, /if \(requestId !== cardRequestRef\.current\) return;/);
});

test("matches sheet interval is cleared on close/key change", () => {
  assert.match(matches, /const timer = window\.setInterval\(sign, AVATAR_URL_REFRESH_MS\);/);
  assert.match(matches, /window\.clearInterval\(timer\);/);
});

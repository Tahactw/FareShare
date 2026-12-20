// Regression coverage for #1385 (notifications bell audit): the
// unread badge must not stay cleared when the mark-read write fails,
// and the sheet scrim must use the --fs-scrim design token instead of
// a hardcoded bg-black/60. Static source scan only: no DOM, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bell = readFileSync(
  new URL("../src/components/NotificationsBell.tsx", import.meta.url),
  "utf8",
);
const globals = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

test("failed mark-read resyncs instead of swallowing the error", () => {
  assert.doesNotMatch(bell, /\.then\(\(\) => undefined\)/);
  assert.match(bell, /\.then\(\(\{ error \}\) => \{/);
  assert.match(bell, /void load\(\);/);
});

test("sheet scrim uses the --fs-scrim token, no hardcoded black", () => {
  assert.doesNotMatch(bell, /bg-black/);
  assert.match(bell, /bg-\[var\(--fs-scrim\)\]/);
  const occurrences = globals.match(/--fs-scrim:/g) ?? [];
  assert.ok(occurrences.length >= 2, "--fs-scrim in dark and light");
});

test("badge caps display but aria announces the full count", () => {
  assert.match(bell, /unread > 9 \? "٩\+" : arNum\(unread\)/);
  assert.match(bell, /aria-label=\{\s*unread > 0 \? `الإشعارات، \$\{unreadLabel\(unread\)\}`/);
  assert.match(bell, /h-11 w-11/);
});

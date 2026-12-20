// Cairo-pinned date/time display (remy-work 2026-12-20).
// FareShare times are Cairo campus times: 34 call sites already pin
// timeZone "Africa/Cairo", but the meetup departure formatter, lobby
// chat timestamps, admin verification/safety times and the
// notifications date fallback silently used the device timezone — a
// phone set to another zone showed shifted trip times and wrong
// same-day/same-year boundaries. Every Intl.DateTimeFormat and
// toLocaleDateString in src/ must pin the zone, except the one
// deliberate exception below.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Deliberate device-TZ exceptions, keyed by file + formatter name.
// refund_sent_at is a real event timestamp; the subscription period
// dates beside it pin Cairo (see the comment in that file).
const EXCEPTIONS = new Map([
  [
    "src/components/DriverSubscriptionCard.tsx:dateFormatter",
    "refund_sent_at event timestamp stays device-local by design",
  ],
]);

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

test("every date/time formatter in src pins Africa/Cairo", () => {
  const offenders = [];
  for (const file of sourceFiles(path.join(root, "src"))) {
    const rel = path.relative(root, file);
    const text = readFileSync(file, "utf8");
    // Intl.DateTimeFormat("ar-EG", { ... }) — options object is the
    // first {...} after the locale; nested braces do not occur there.
    for (const match of text.matchAll(
      /(?:const|let|var)?\s*(\w+)?\s*=?\s*new Intl\.DateTimeFormat\(\s*["'][^"']+["']\s*,\s*\{([^}]*)\}/g,
    )) {
      const [, name, options] = match;
      if (options.includes("timeZone")) continue;
      if (name && EXCEPTIONS.has(`${rel}:${name}`)) continue;
      const line = text.slice(0, match.index).split("\n").length;
      offenders.push(`${rel}:${line} Intl.DateTimeFormat without timeZone`);
    }
    for (const match of text.matchAll(/\.toLocaleDateString\(/g)) {
      const window = text.slice(match.index, match.index + 400);
      if (window.includes("timeZone")) continue;
      const line = text.slice(0, match.index).split("\n").length;
      offenders.push(`${rel}:${line} toLocaleDateString without timeZone`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the device-TZ exception list has no stale entries", () => {
  for (const key of EXCEPTIONS.keys()) {
    const [rel, name] = key.split(":");
    const text = readFileSync(path.join(root, rel), "utf8");
    assert.match(
      text,
      new RegExp(`const ${name} = new Intl\\.DateTimeFormat\\(`),
      `${key} no longer exists — drop it from EXCEPTIONS`,
    );
  }
});

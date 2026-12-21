// PWA update notice dismissal is session-scoped (pr-watch 2026-12-21).
// The header rule is "Dismissing hides it for this session", but
// dismissed was plain useState — any full reload in the same session
// (manual refresh, chunk-error auto-reload) remounted the notice and
// nagged again after «بعدين». Persist a bare flag in sessionStorage,
// read it before worker detection, write it on dismiss, both
// best-effort under blocked storage.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(
  path.join(root, "src/components/PwaUpdateNotice.tsx"),
  "utf8",
);

test("dismissal persists in sessionStorage under a namespaced key", () => {
  assert.match(source, /const DISMISSED_KEY = "fs-pwa-update-dismissed";/);
  assert.match(
    source,
    /window\.sessionStorage\.setItem\(DISMISSED_KEY, "1"\)/,
  );
  assert.match(
    source,
    /window\.sessionStorage\.getItem\(DISMISSED_KEY\) === "1"/,
  );
});

test("stored dismissal is read before worker detection and guards render", () => {
  const readAt = source.indexOf("getItem(DISMISSED_KEY)");
  const detectAt = source.indexOf('navigator.serviceWorker\n      .register');
  assert.ok(readAt !== -1 && detectAt !== -1 && readAt < detectAt);
  // A waiting worker found after the read cannot override dismissal:
  // both states gate the render.
  assert.match(source, /if \(!waiting \|\| dismissed\) return null;/);
});

test("storage access is best-effort (blocked storage cannot crash)", () => {
  const reads = source.match(/try \{[^}]*sessionStorage\.getItem/s);
  const writes = source.match(/try \{[^}]*sessionStorage\.setItem/s);
  assert.ok(reads, "getItem wrapped in try");
  assert.ok(writes, "setItem wrapped in try");
});

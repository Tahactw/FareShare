// Boarding PINs are real credentials (stored on trips, verified
// server-side with attempt limiting) but were generated with
// Math.random at 4 call sites. They must come from the shared
// WebCrypto helper with rejection sampling; Math.random may only
// remain as the no-WebCrypto fallback inside that helper.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lib = readFileSync(path.join(root, "src/lib/boarding-pin.ts"), "utf8");

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

test("helper uses WebCrypto Uint16 rejection sampling, uniform 1000-9999", () => {
  assert.match(lib, /cryptoObj\.getRandomValues\(buf\)/);
  assert.match(lib, /new Uint16Array\(1\)/);
  assert.match(lib, /REJECTION_LIMIT = 63000/);
  assert.equal(63000 % 9000, 0);
  assert.ok(63000 + 9000 > 65536, "63000 is largest multiple of 9000 < 65536");
  assert.match(lib, /while \(value >= REJECTION_LIMIT\)/);
  assert.match(lib, /1000 \+ \(value % PIN_RANGE\)/);
});

test("no Math.random PIN generation outside the helper fallback", () => {
  for (const file of sourceFiles(path.join(root, "src"))) {
    const rel = path.relative(root, file);
    if (rel === "src/lib/boarding-pin.ts") continue;
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /Math\.random\(\) \* 9000/, rel);
    assert.doesNotMatch(src, /1000 \+ Math\.floor\(Math\.random/, rel);
  }
});

test("all four trip-creation sites use the helper", () => {
  for (const rel of ["src/app/commute/new/page.tsx", "src/app/matches/page.tsx"]) {
    const src = readFileSync(path.join(root, rel), "utf8");
    assert.equal(src.match(/generateBoardingPin\(\)/g)?.length, 2, rel);
    assert.match(src, /from '@\/lib\/boarding-pin'/, rel);
  }
});

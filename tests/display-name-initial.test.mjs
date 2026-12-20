// Avatar initials used name.trim().charAt(0) at 8 sites: a UTF-16
// code unit, so an emoji/astral-first display name rendered a lone
// surrogate (�) in every avatar circle and a vocalized Arabic first
// letter lost its combining marks. First-name sites split(" ")[0]
// without trim blanked the greeting for a leading-space stored name.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { firstNameOf, nameInitial } from "../src/lib/display-name.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("nameInitial keeps astral and combining first graphemes whole", () => {
  assert.equal(nameInitial("🚀 طه", "؟"), "🚀");
  assert.equal(nameInitial("👨‍👩‍👧 عيلة", "؟"), "👨‍👩‍👧");
  assert.equal(nameInitial("طَاها", "؟"), "طَ");
  assert.equal(nameInitial("طه محمد", "؟"), "ط");
  assert.equal(nameInitial("  Ahmed", "؟"), "A");
});

test("nameInitial skips invisible paste artifacts and falls back when blank", () => {
  assert.equal(nameInitial("\u200Fطه", "؟"), "ط");
  assert.equal(nameInitial("\uFEFF Ahmed", "؟"), "A");
  assert.equal(nameInitial("", "؟"), "؟");
  assert.equal(nameInitial("   ", "ف"), "ف");
  assert.equal(nameInitial(null, "س"), "س");
  assert.equal(nameInitial(undefined, "؟"), "؟");
});

test("firstNameOf trims and splits on any whitespace", () => {
  assert.equal(firstNameOf("  طه محمد", "بيك"), "طه");
  assert.equal(firstNameOf("\tAhmed\tMohamed", "بيك"), "Ahmed");
  assert.equal(firstNameOf("طه", "بيك"), "طه");
  assert.equal(firstNameOf("   ", "بيك"), "بيك");
  assert.equal(firstNameOf(null, "طالب معانا"), "طالب معانا");
});

test("no src surface goes back to charAt(0) initials or untrimmed split", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
  for (const file of walk(path.join(root, "src"))) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    const rel = path.relative(root, file);
    const src = readFileSync(file, "utf8");
    if (rel !== "src/lib/display-name.ts") {
      assert.ok(!src.includes(".charAt(0)"), `${rel} uses charAt(0)`);
    }
    // DriverSubscriptionCard splits a formatted month label
    // ("ديسمبر ٢٠٢٦"), not a stored name — formatter output never
    // carries a leading space.
    if (rel !== "src/components/DriverSubscriptionCard.tsx" && rel !== "src/lib/display-name.ts") {
      assert.ok(!src.includes('split(" ")[0]'), `${rel} uses split(" ")[0]`);
    }
  }
});

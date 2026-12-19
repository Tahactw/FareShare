// Admin verification queue must show the pinned identity under review:
// gender (gates female_only/male_only trips) and campus, not just
// name/faculty/email.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/admin/verifications/page.tsx", import.meta.url),
  "utf8",
);

test("queue selects gender and campus name with the joined profile", () => {
  const selects = page.match(/university_email, gender, campuses\(name\)/g) ?? [];
  assert.equal(selects.length, 2, "initial load + silent refresh");
});

test("identity line renders gender and campus with missing-value copy", () => {
  assert.ok(page.includes("identityLine(profile)"));
  for (const copy of ["أنثى", "ذكر", "الفرع غير مسجل", "الجنس غير مسجل", "البيانات الشخصية غير مكتملة"]) {
    assert.ok(page.includes(copy), copy);
  }
});

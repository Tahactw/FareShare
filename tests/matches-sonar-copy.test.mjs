// Issue #1008: no database-limit string in the sonar UI (/matches).
// Verified on main: query .limit() calls exist but no user-visible copy
// mentions a database or a limit. This contract locks that: quoted string
// literals in the matches page must not contain database/limit wording.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const matches = readFileSync(
  new URL("../src/app/matches/page.tsx", import.meta.url),
  "utf8",
);

test("matches copy has no database or limit wording", () => {
  const literals = matches.match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? [];
  assert.ok(literals.length > 0);
  for (const literal of literals) {
    assert.doesNotMatch(literal, /database|قاعدة البيانات|\blimit\b/i);
  }
});

test("matches page shows no database-limit phrase anywhere", () => {
  assert.doesNotMatch(matches, /database limit|حد قاعدة البيانات/i);
});

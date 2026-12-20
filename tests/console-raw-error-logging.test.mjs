// Issue #1356: raw Supabase/storage error objects logged to the
// browser console can carry request details, object keys and user
// data onto a shared device. Every console.* call in src/ must log
// only a fixed string tag, optionally followed by a status/code
// extracted through statusOf()/errorCode() — never a raw error
// object, a message body, or an interpolated identifier (user/trip/
// intent ids included).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

function sourceFiles(dir) {
  return readdirSync(new URL(`../${dir}`, import.meta.url), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

// Extract the argument text of every console.*(...) call, balancing
// parentheses and ignoring parens inside string/template literals.
function consoleCalls(source) {
  const calls = [];
  const pattern = /console\.(?:error|warn|log|info|debug)\s*\(/g;
  while (pattern.exec(source) !== null) {
    let depth = 1;
    let i = pattern.lastIndex;
    let quote = null;
    while (i < source.length && depth > 0) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
      }
      i += 1;
    }
    calls.push(source.slice(pattern.lastIndex, i - 1).trim());
  }
  return calls;
}

const SAFE_CALL =
  /^"[^"${}]*"(?:\s*,\s*(?:statusOf|errorCode)\([A-Za-z_$][\w$]*\))?$/;

test("no console.* call in src logs a raw object, message, or identifier", () => {
  let total = 0;
  for (const path of sourceFiles("src")) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    for (const args of consoleCalls(source)) {
      total += 1;
      assert.match(
        args,
        SAFE_CALL,
        `${path}: console call must be a fixed tag plus optional statusOf()/errorCode(), got: ${args}`,
      );
    }
  }
  assert.ok(total > 0, "expected at least one console call to census");
});

test("errorCode only ever returns a status number or allowlisted code", () => {
  const helper = readFileSync(
    new URL("../src/lib/safe-error-log.ts", import.meta.url),
    "utf8",
  );
  // Numeric HTTP status / statusCode, or a short code token with no
  // spaces, slashes or punctuation that could embed a key/URL/PII.
  assert.match(helper, /typeof e\?\.status === "number"/);
  assert.match(helper, /\^\[A-Za-z0-9_\]\{1,32\}\$/);
  assert.doesNotMatch(helper, /\.message/);
});

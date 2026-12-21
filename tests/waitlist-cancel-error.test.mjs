// Lobby waitlist-cancel false-success guard (pr-watch 2026-12-21).
//
// cancelWaitlist() discarded the leave_waitlist RPC result and cleared
// the waitlist row unconditionally. PostgREST failures resolve as
// { data: null, error } instead of throwing, so an offline or
// expired-session cancel looked successful: the card disappeared while
// the server row stayed waiting/offered (an offered seat's hold was
// never released to the next waiter) and no error was shown. The fix
// mirrors acceptWaitlistOffer in the same file: destructure the error,
// throw it, clear the row only on confirmed success, and surface the
// failure in the existing waitlistError slot. leave_waitlist returning
// 'not_waiting' is data, not an error, and still clears the row.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lobby = readFileSync(
  path.join(root, "src/app/trips/[id]/lobby/ClientPage.tsx"),
  "utf8",
);

function handlerBody(name) {
  const start = lobby.indexOf(`async function ${name}()`);
  assert.notEqual(start, -1, `${name} not found`);
  const rest = lobby.slice(start);
  const next = rest.indexOf("\n  async function ", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

test("cancelWaitlist checks the leave_waitlist RPC error before clearing the row", () => {
  const body = handlerBody("cancelWaitlist");
  assert.match(
    body,
    /const \{ error \} = await db\.rpc\('leave_waitlist'/,
    "RPC result must be destructured, not discarded",
  );
  assert.match(body, /if \(error\) throw error;/);
  const errorCheck = body.indexOf("if (error) throw error;");
  const clearRow = body.indexOf("setWaitlistRow(null)");
  assert.ok(clearRow > errorCheck, "row clears only after the error check");
});

test("cancelWaitlist surfaces failure in waitlistError and keeps the row", () => {
  const body = handlerBody("cancelWaitlist");
  assert.match(body, /setWaitlistError\(null\)/);
  const catchAt = body.indexOf("} catch");
  assert.notEqual(catchAt, -1, "cancelWaitlist needs a catch");
  const catchBody = body.slice(catchAt);
  assert.match(catchBody, /setWaitlistError\(/);
  assert.doesNotMatch(
    catchBody,
    /setWaitlistRow\(null\)/,
    "failure must not clear the waitlist row",
  );
});

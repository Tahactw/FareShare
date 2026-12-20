// Recovery-exit password clear (pr-watch 2026-12-20): after a
// successful password-recovery update the form flipped to sign-in
// with the just-set new password still in state — prefilled in the
// sign-in field, revealable with the eye toggle on a shared device,
// and confirmPassword retained it too. The session-missing exit had
// the same leak. Both exits must clear password, confirmPassword
// and showPassword. Gemini (API CLI flash-lite) GO.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const auth = readFileSync(
  new URL("../src/app/auth/AuthClient.tsx", import.meta.url),
  "utf8",
);

function sliceBetween(source, startMarker, endMarker) {
  const at = source.indexOf(startMarker);
  assert.notEqual(at, -1, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, at);
  assert.notEqual(end, -1, `missing ${endMarker}`);
  return source.slice(at, end);
}

test("recovery success clears the new password before sign-in renders", () => {
  const body = sliceBetween(
    auth,
    "await auth.updatePassword(password)",
    "} catch (err) {",
  );
  for (const clear of [
    'setPassword("")',
    'setConfirmPassword("")',
    "setShowPassword(false)",
  ]) {
    assert.ok(body.includes(clear), `success exit must ${clear}`);
  }
  assert.ok(
    body.indexOf('setPassword("")') < body.indexOf('setMode("signin")'),
    "password cleared before the sign-in form renders",
  );
});

test("session-missing recovery exit clears the typed password too", () => {
  const body = sliceBetween(
    auth,
    "if (/session missing/i.test(raw)) {",
    "setError(friendlyAuthError(err));",
  );
  for (const clear of [
    'setPassword("")',
    'setConfirmPassword("")',
    "setShowPassword(false)",
  ]) {
    assert.ok(body.includes(clear), `session-missing exit must ${clear}`);
  }
});

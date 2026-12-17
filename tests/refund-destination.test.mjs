// Regression coverage for the pro-rata refund destination validation
// (issue #841). Pure function only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeRefundDestination } from "../src/lib/normalize-digits.ts";

test("valid Egyptian mobiles pass, canonicalized to the local 01 form", () => {
  assert.equal(normalizeRefundDestination("01012345678"), "01012345678");
  assert.equal(normalizeRefundDestination("01112345678"), "01112345678");
  assert.equal(normalizeRefundDestination("01212345678"), "01212345678");
  assert.equal(normalizeRefundDestination("01512345678"), "01512345678");
  // Arabic-Indic and Eastern Arabic digits normalize before checking.
  assert.equal(normalizeRefundDestination("٠١٠١٢٣٤٥٦٧٨"), "01012345678");
  assert.equal(normalizeRefundDestination("۰۱۰۱۲۳۴۵۶۷۸"), "01012345678");
  // Optional +20, with the separators people actually type.
  assert.equal(normalizeRefundDestination("+201012345678"), "01012345678");
  assert.equal(normalizeRefundDestination("+20 101 234 5678"), "01012345678");
  assert.equal(normalizeRefundDestination("010-1234-5678"), "01012345678");
  assert.equal(normalizeRefundDestination(" 01012345678 "), "01012345678");
});

test("valid InstaPay handles pass exactly as typed", () => {
  assert.equal(normalizeRefundDestination("taha@instapay"), "taha@instapay");
  assert.equal(
    normalizeRefundDestination("taha.mohammed_1@instapay"),
    "taha.mohammed_1@instapay",
  );
  assert.equal(normalizeRefundDestination("Taha@InstaPay"), "Taha@InstaPay");
});

test("typos, short and garbage destinations are rejected", () => {
  // One digit short / one digit long (the classic typo).
  assert.equal(normalizeRefundDestination("0101234567"), null);
  assert.equal(normalizeRefundDestination("010123456789"), null);
  // 013/014/016… are not Egyptian mobile prefixes.
  assert.equal(normalizeRefundDestination("01312345678"), null);
  assert.equal(normalizeRefundDestination("01612345678"), null);
  // Landline, foreign, bare handle, wrong suffix, garbage.
  assert.equal(normalizeRefundDestination("0223456789"), null);
  assert.equal(normalizeRefundDestination("+14155552671"), null);
  assert.equal(normalizeRefundDestination("taha"), null);
  assert.equal(normalizeRefundDestination("taha@gmail.com"), null);
  assert.equal(normalizeRefundDestination("taha@instapayy"), null);
  assert.equal(normalizeRefundDestination(""), null);
  assert.equal(normalizeRefundDestination("12345"), null);
  assert.equal(normalizeRefundDestination("abcdefghij"), null);
  assert.equal(normalizeRefundDestination("01012abc678"), null);
  assert.equal(normalizeRefundDestination("@instapay"), null);
  assert.equal(normalizeRefundDestination("ta@instapay"), null);
  assert.equal(normalizeRefundDestination("foo..bar@instapay"), null);
  assert.equal(normalizeRefundDestination("foo.@instapay"), null);
  assert.equal(normalizeRefundDestination(".foo@instapay"), null);
});

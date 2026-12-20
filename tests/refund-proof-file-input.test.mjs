// Admin refund-proof file input (pr-watch 2026-12-20): it was the only
// file input that never reset its value and did not validate at pick
// time. Identity invalidation clears refundFilesRef + names while the
// input can stay mounted, so re-picking the same proof fired no change
// event; an invalid file showed its name as accepted until send time.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const admin = readFileSync(
  new URL("../src/components/AdminDriverSubscriptions.tsx", import.meta.url),
  "utf8",
);

test("refund-proof input resets value and validates at pick time", () => {
  const inputAt = admin.indexOf('accept={DOCUMENT_ACCEPT}');
  assert.notEqual(inputAt, -1);
  const handler = admin.slice(inputAt, inputAt + 2200);
  const resetAt = handler.indexOf('event.currentTarget.value = "";');
  const validateAt = handler.indexOf("isAllowedUploadFile(file, DOCUMENT_MIME_TYPES)");
  const storeAt = handler.indexOf("refundFilesRef.current.set(row.id, file)");
  assert.notEqual(resetAt, -1, "input value must reset unconditionally");
  assert.notEqual(validateAt, -1, "file must validate at pick time");
  assert.ok(resetAt < storeAt, "reset happens before storing the file");
  assert.ok(validateAt < storeAt, "validation happens before storing");
  assert.match(handler, /refundFilesRef\.current\.delete\(row\.id\)/);
});

test("every file input site resets its value somewhere in the file", () => {
  const sites = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".tsx")) {
        const text = readFileSync(path, "utf8");
        if (text.includes('type="file"')) sites.push([path, text]);
      }
    }
  };
  walk(new URL("../src", import.meta.url).pathname);
  assert.ok(sites.length >= 5, `expected file input sites, got ${sites.length}`);
  for (const [path, text] of sites) {
    assert.match(text, /\.value = ""/, `${path} never resets its file input`);
  }
});

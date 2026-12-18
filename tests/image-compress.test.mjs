// Regression coverage for client-side upload compression (issue #823).
// Pure rules only: no canvas, no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  AVATAR_MAX_EDGE,
  DOCUMENT_MAX_EDGE,
  compressImageFile,
  isCompressibleImageType,
  scaledDimensions,
} from "../src/lib/image-compress.ts";

test("only JPEG/PNG/WebP are compressible; PDF/HEIC untouched", () => {
  assert.equal(isCompressibleImageType("image/jpeg"), true);
  assert.equal(isCompressibleImageType("image/png"), true);
  assert.equal(isCompressibleImageType("image/webp"), true);
  assert.equal(isCompressibleImageType("application/pdf"), false);
  assert.equal(isCompressibleImageType("image/heic"), false);
  assert.equal(isCompressibleImageType("image/heif"), false);
  assert.equal(isCompressibleImageType(""), false);
});

test("documents cap the long edge at 1600, avatars at 512", () => {
  assert.deepEqual(scaledDimensions(4032, 3024, DOCUMENT_MAX_EDGE), {
    width: 1600,
    height: 1200,
    scaled: true,
  });
  assert.deepEqual(scaledDimensions(3024, 4032, DOCUMENT_MAX_EDGE), {
    width: 1200,
    height: 1600,
    scaled: true,
  });
  assert.deepEqual(scaledDimensions(1024, 1024, AVATAR_MAX_EDGE), {
    width: 512,
    height: 512,
    scaled: true,
  });
});

test("in-bounds images are never upscaled or resized", () => {
  assert.deepEqual(scaledDimensions(1200, 900, DOCUMENT_MAX_EDGE), {
    width: 1200,
    height: 900,
    scaled: false,
  });
  assert.deepEqual(scaledDimensions(1600, 1200, DOCUMENT_MAX_EDGE), {
    width: 1600,
    height: 1200,
    scaled: false,
  });
});

test("PDF/HEIC files pass through compressImageFile unchanged", async () => {
  const pdf = new File(["%PDF"], "id.pdf", { type: "application/pdf" });
  assert.equal(await compressImageFile(pdf, "application/pdf", "document"), pdf);
  const heic = new File(["heic"], "id.heic", { type: "image/heic" });
  assert.equal(await compressImageFile(heic, "image/heic", "document"), heic);
});

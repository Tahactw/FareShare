// Regression coverage for client-side upload compression (issue #823).
// Pure rules only: no canvas, no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  AVATAR_MAX_EDGE,
  DOCUMENT_MAX_EDGE,
  compressImageFile,
  imageReencodeTargetType,
  isCompressibleImageType,
  isHeicImageType,
  keyWithImageExtension,
  scaledDimensions,
} from "../src/lib/image-compress.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("only JPEG/PNG/WebP are compressible; HEIC re-encodes to JPEG, PDF untouched", () => {
  assert.equal(isCompressibleImageType("image/jpeg"), true);
  assert.equal(isCompressibleImageType("image/png"), true);
  assert.equal(isCompressibleImageType("image/webp"), true);
  assert.equal(isCompressibleImageType("application/pdf"), false);
  assert.equal(isCompressibleImageType("image/heic"), false);
  assert.equal(isCompressibleImageType("image/heif"), false);
  assert.equal(isCompressibleImageType(""), false);
  // Issue #1409: HEIC/HEIF are not "compressible" in place, but they
  // must decode + re-encode to JPEG (or fail closed) so their
  // EXIF/GPS never uploads. PDF is the documented residual: no
  // re-encode target.
  assert.equal(isHeicImageType("image/heic"), true);
  assert.equal(isHeicImageType("image/heif"), true);
  assert.equal(isHeicImageType("image/heic-sequence"), true);
  assert.equal(isHeicImageType("image/jpeg"), false);
  assert.equal(imageReencodeTargetType("image/jpeg"), "image/jpeg");
  assert.equal(imageReencodeTargetType("image/png"), "image/png");
  assert.equal(imageReencodeTargetType("image/webp"), "image/webp");
  assert.equal(imageReencodeTargetType("image/heic"), "image/jpeg");
  assert.equal(imageReencodeTargetType("image/heif"), "image/jpeg");
  assert.equal(imageReencodeTargetType("image/heic-sequence"), "image/jpeg");
  assert.equal(imageReencodeTargetType("application/pdf"), null);
  assert.equal(imageReencodeTargetType("image/gif"), null);
  assert.equal(imageReencodeTargetType(""), null);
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

test("PDF passes through compressImageFile unchanged (documented #1409 residual)", async () => {
  const pdf = new File(["%PDF"], "id.pdf", { type: "application/pdf" });
  assert.equal(await compressImageFile(pdf, "application/pdf", "document"), pdf);
});

// Issue #1403: canvas re-encode is what strips EXIF/GPS, so no
// compressible path may return the original bytes. Stub the decode +
// canvas surface compressImageFile uses (createImageBitmap, document).
async function withCanvasStub({ width = 100, height = 100, blob, ctx = true, decodeFails = false }, run) {
  const savedBitmap = globalThis.createImageBitmap;
  const savedDocument = globalThis.document;
  globalThis.createImageBitmap = async () => {
    if (decodeFails) throw new Error("decode_failed");
    return { width, height, close() {} };
  };
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => (ctx ? { drawImage() {}, fillRect() {} } : null),
      // blob may be a function of the requested type, to model a
      // browser that cannot encode WebP (silent PNG fallback / null).
      toBlob: (cb, type) => cb(typeof blob === "function" ? blob(type) : blob),
    }),
  };
  try {
    return await run();
  } finally {
    if (savedBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = savedBitmap;
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
}

test("small in-bounds JPEG is re-encoded, never returned as original bytes", async () => {
  const original = new File(["original-with-exif"], "avatar.jpg", { type: "image/jpeg" });
  const out = await withCanvasStub(
    { blob: new Blob(["re-encoded"], { type: "image/jpeg" }) },
    () => compressImageFile(original, "image/jpeg", "avatar"),
  );
  assert.notEqual(out, original);
  assert.equal(await out.text(), "re-encoded");
  assert.equal(out.type, "image/jpeg");
});

test("re-encode that grows the file is still used (metadata strip wins)", async () => {
  const original = new File(["tiny"], "id.png", { type: "image/png" });
  const grown = new Blob(["x".repeat(4096)], { type: "image/png" });
  const out = await withCanvasStub({ blob: grown }, () =>
    compressImageFile(original, "image/png", "document"),
  );
  assert.notEqual(out, original);
  assert.equal(out.size, grown.size);
});

test("re-encode failure fails closed instead of uploading original bytes", async () => {
  const original = new File(["original-with-exif"], "id.jpg", { type: "image/jpeg" });
  // Decode failure, missing 2d context, null blob, wrong blob type.
  await withCanvasStub({ decodeFails: true, blob: null }, async () => {
    await assert.rejects(compressImageFile(original, "image/jpeg", "document"), /upload_url_failed:/);
  });
  await withCanvasStub({ ctx: false, blob: null }, async () => {
    await assert.rejects(compressImageFile(original, "image/jpeg", "document"), /upload_url_failed:/);
  });
  await withCanvasStub({ blob: null }, async () => {
    await assert.rejects(compressImageFile(original, "image/jpeg", "document"), /upload_url_failed:/);
  });
  // A blob of some other type that is not the PNG fallback, on both
  // the requested-type and fallback encodes, still fails closed.
  await withCanvasStub(
    { blob: () => new Blob(["webp-bytes"], { type: "image/webp" }) },
    async () => {
      await assert.rejects(compressImageFile(original, "image/jpeg", "document"), /upload_url_failed:/);
    },
  );
});

// PR #1407 review (Remy): older Safari/WebKit decodes WebP but
// canvas.toBlob('image/webp') silently falls back to PNG — a valid
// WebP must upload as the PNG re-encode, not fail forever.
test("WebP on a browser that cannot encode WebP falls back to PNG re-encode", async () => {
  const original = new File(["webp-with-exif"], "id.webp", { type: "image/webp" });
  // Silent PNG fallback from toBlob('image/webp').
  const silent = await withCanvasStub(
    { blob: () => new Blob(["png-re-encoded"], { type: "image/png" }) },
    () => compressImageFile(original, "image/webp", "document"),
  );
  assert.notEqual(silent, original);
  assert.equal(silent.type, "image/png");
  assert.equal(silent.name, "id.png");
  assert.equal(await silent.text(), "png-re-encoded");
  // Null for WebP, PNG when explicitly asked.
  const explicit = await withCanvasStub(
    {
      blob: (type) =>
        type === "image/png" ? new Blob(["png-re-encoded"], { type: "image/png" }) : null,
    },
    () => compressImageFile(original, "image/webp", "avatar"),
  );
  assert.equal(explicit.type, "image/png");
  assert.equal(explicit.name, "id.png");
});

// Issue #1409: HEIC/HEIF decode where supported (Safari/WebKit) and
// re-encode to JPEG; where decode is unsupported they fail closed.
// Either way the original bytes with EXIF/GPS never upload.
test("HEIC re-encodes to JPEG, never returned as original bytes", async () => {
  const original = new File(["heic-with-exif"], "id.heic", { type: "image/heic" });
  const out = await withCanvasStub(
    { blob: (type) => new Blob([`re-encoded-${type}`], { type }) },
    () => compressImageFile(original, "image/heic", "document"),
  );
  assert.notEqual(out, original);
  assert.equal(out.type, "image/jpeg");
  assert.equal(out.name, "id.jpg");
  assert.equal(await out.text(), "re-encoded-image/jpeg");
  const heif = new File(["heif-with-exif"], "licence.heif", { type: "image/heif" });
  const outHeif = await withCanvasStub(
    { blob: (type) => new Blob(["re-encoded"], { type }) },
    () => compressImageFile(heif, "image/heif", "document"),
  );
  assert.equal(outHeif.type, "image/jpeg");
  assert.equal(outHeif.name, "licence.jpg");
});

test("HEIC on a browser that cannot decode it fails closed", async () => {
  const original = new File(["heic-with-exif"], "id.heic", { type: "image/heic" });
  await withCanvasStub({ decodeFails: true, blob: null }, async () => {
    await assert.rejects(compressImageFile(original, "image/heic", "document"), /upload_url_failed:422/);
  });
  // Encode failure after a successful decode also fails closed.
  await withCanvasStub({ blob: null }, async () => {
    await assert.rejects(compressImageFile(original, "image/heic", "document"), /upload_url_failed:422/);
  });
});

test("upload routes HEIC/HEIF through the re-encode path", () => {
  const upload = read("src/lib/upload.ts");
  assert.match(upload, /"image\/heic", "image\/heif"/);
  // Avatar stays JPEG/PNG/WebP-only; documents/ID keep accepting
  // HEIC/HEIF (now re-encoded) and PDF (documented residual).
  assert.match(upload, /AVATAR_ACCEPT =\s*"image\/jpeg,image\/png,image\/webp,\.jpg,\.jpeg,\.png,\.webp"/);
  assert.match(upload, /DOCUMENT_ACCEPT =\s*"image\/jpeg,image\/png,image\/webp,image\/heic,image\/heif,\.heic,\.heif,application\/pdf,\.pdf"/);
  // Same-class guard: a non-allowlisted type reaching
  // uploadVerificationFile directly fails closed instead of
  // uploading original bytes; PDF is the only original-bytes path.
  assert.match(
    upload,
    /\["image\/jpeg", "image\/png", "image\/webp", "image\/heic", "image\/heif", "application\/pdf"\]\.includes\(/,
  );
});

test("storage key extension follows the actual encoded type", () => {
  assert.equal(
    keyWithImageExtension("verifications/u1/student_id-1-abc.webp", "image/png"),
    "verifications/u1/student_id-1-abc.png",
  );
  assert.equal(
    keyWithImageExtension("avatars/u1/avatar-1-abc.webp", "image/png"),
    "avatars/u1/avatar-1-abc.png",
  );
  assert.equal(keyWithImageExtension("verifications/u1/x.jpg", "image/jpeg"), "verifications/u1/x.jpg");
  // HEIC re-encoded to JPEG must not land under the provisional .heic key.
  assert.equal(
    keyWithImageExtension("verifications/u1/student_id-1-abc.heic", "image/jpeg"),
    "verifications/u1/student_id-1-abc.jpg",
  );
});

// upload.ts cannot be imported here (the @/ alias + Supabase client),
// so guard its truthful-key contract and every caller recording the
// actual key the same source-guard way other upload tests do.
test("upload stores fallback bytes under truthful key/contentType and callers record it", () => {
  const upload = read("src/lib/upload.ts");
  assert.match(upload, /actualMimeType = toUpload\.type/);
  assert.match(upload, /keyWithImageExtension\(key, actualMimeType\)/);
  assert.match(upload, /contentType: actualMimeType/);
  assert.match(upload, /onActualKey\?\.\(actualKey\)/);
  assert.match(upload, /return \{ key: actualKey, mimeType: actualMimeType, sizeBytes: toUpload\.size \}/);
  assert.match(upload, /return uploaded\.key;/);
  // The compressor must stay lazy-loaded: upload.ts is imported for
  // avatar URLs by /home, /matches and the lobby, and a static import
  // tipped /home over its perf budget (PR #1407 review).
  assert.doesNotMatch(upload, /^import \{[^}]*compressImageFile/m);
  assert.match(upload, /await import\("@\/lib\/image-compress"\)/);
  for (const rel of [
    "src/app/onboarding/page.tsx",
    "src/app/profile/page.tsx",
    "src/app/driver/vehicles/page.tsx",
    "src/components/AdminDriverSubscriptions.tsx",
    "src/components/DriverSubscriptionCard.tsx",
  ]) {
    const src = read(rel);
    assert.match(src, /onActualKey:/, rel);
    assert.match(src, /= uploaded\.key;/, rel);
  }
});

// Client-side image compression before upload (issue #823).
//
// Uploads used to send the raw file (up to 10MB) straight to storage: on
// campus mobile data an 8MB ID photo was a long silent spinner. Large
// JPEG/PNG/WebP images are now downscaled/re-encoded via canvas first.
// PDFs and HEIC/HEIF are never touched (canvas cannot decode HEIC
// reliably).
//
// Issue #1403: the canvas re-encode is also what strips EXIF/GPS, capture
// time and device model, so EVERY compressible image is re-encoded
// before upload — no size skip, no "would grow" fallback to the original
// bytes (avatar signed URLs reach other members, and verification
// documents never need home-location GPS). If re-encoding genuinely
// fails, the upload fails closed with the existing upload error shape
// instead of sending the original bytes.
//
// The output normally keeps the input MIME type. Browsers that decode
// WebP but cannot encode it (older Safari/WebKit) silently fall back to
// PNG in canvas.toBlob; that PNG re-encode is accepted instead of
// failing a valid upload forever, and the returned File carries the
// ACTUAL type so upload.ts can make the storage key extension and
// contentType truthful for the bytes sent (never PNG under a .webp key).

export type UploadKind = "document" | "avatar";
export type UploadStage = "compressing" | "uploading";

export const DOCUMENT_MAX_EDGE = 1600;
export const AVATAR_MAX_EDGE = 512;
export const COMPRESS_QUALITY = 0.82;

const COMPRESSIBLE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

// Universally encodable fallback when the requested type cannot be
// encoded: PNG preserves transparency (a JPEG fallback would flatten
// alpha) and every canvas encoder supports it.
export const FALLBACK_ENCODE_TYPE = "image/png";

const EXTENSION_BY_IMAGE_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

// Swap a storage key's (or file name's) extension to match the actual
// encoded type, so a PNG fallback never lands under a .webp key.
export function keyWithImageExtension(key: string, mimeType: string): string {
  const ext = EXTENSION_BY_IMAGE_TYPE[mimeType.toLowerCase()];
  if (!ext) return key;
  return /\.[^./]+$/.test(key) ? key.replace(/\.[^./]+$/, `.${ext}`) : `${key}.${ext}`;
}

export function isCompressibleImageType(mimeType: string): boolean {
  return COMPRESSIBLE_TYPES.has(mimeType.toLowerCase());
}

// Aspect-preserving downscale to a long-edge cap; never upscales.
export function scaledDimensions(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number; scaled: boolean } {
  const longEdge = Math.max(width, height);
  if (!Number.isFinite(longEdge) || longEdge <= maxEdge || longEdge <= 0) {
    return { width, height, scaled: false };
  }
  const ratio = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

async function decodeImage(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    // imageOrientation "from-image" applies the EXIF rotation phone
    // cameras embed; without it a portrait ID photo can land sideways.
    // Older engines reject the options bag — retry without it.
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      bitmap = await createImageBitmap(file);
    }
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("image_decode_failed"));
      img.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

// Returns the canvas re-encoded File for every compressible type (EXIF
// stripped, issue #1403), or the original file untouched only when the
// type is not compressible (PDF/HEIC/HEIF). The returned File's type is
// the type actually encoded: the requested type, or PNG when the
// browser cannot encode the requested type (older Safari/WebKit WebP).
// A compressible image that cannot be re-encoded at all throws the
// existing `upload_url_failed:<status>` shape (422, not 401/403/413)
// so callers show their existing generic upload copy and the original
// bytes never reach storage.
export async function compressImageFile(
  file: File,
  mimeType: string,
  kind: UploadKind,
): Promise<File> {
  if (!isCompressibleImageType(mimeType)) return file;
  const maxEdge = kind === "avatar" ? AVATAR_MAX_EDGE : DOCUMENT_MAX_EDGE;
  let decoded: Awaited<ReturnType<typeof decodeImage>> | null = null;
  try {
    if (typeof document === "undefined") throw new Error("no_document");
    decoded = await decodeImage(file);
    const target = scaledDimensions(decoded.width, decoded.height, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no_2d_context");
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);
    const encode = (type: string) =>
      new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, type, COMPRESS_QUALITY),
      );
    let blob = await encode(mimeType);
    let actualType = mimeType;
    if (!blob || blob.type !== mimeType) {
      // The browser cannot encode the requested type (older
      // Safari/WebKit decodes WebP but canvas.toBlob silently falls
      // back to PNG, or returns null). Accept that PNG re-encode — it
      // still strips EXIF/GPS — or explicitly encode PNG, instead of
      // failing a valid file forever with generic retry copy. The
      // caller keys/contentTypes the upload by the returned type.
      // Size never gates acceptance: a larger re-encode still wins
      // over original bytes carrying EXIF/GPS.
      if (blob && blob.type === FALLBACK_ENCODE_TYPE && mimeType !== FALLBACK_ENCODE_TYPE) {
        actualType = FALLBACK_ENCODE_TYPE;
      } else if (mimeType !== FALLBACK_ENCODE_TYPE) {
        blob = await encode(FALLBACK_ENCODE_TYPE);
        actualType = FALLBACK_ENCODE_TYPE;
      }
      if (!blob || blob.type !== actualType) throw new Error("reencode_failed");
    }
    return new File([blob], keyWithImageExtension(file.name, actualType), {
      type: actualType,
      lastModified: file.lastModified,
    });
  } catch {
    throw new Error("upload_url_failed:422");
  } finally {
    decoded?.close();
  }
}

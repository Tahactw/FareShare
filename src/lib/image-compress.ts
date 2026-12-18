// Client-side image compression before upload (issue #823).
//
// Uploads used to send the raw file (up to 10MB) straight to storage: on
// campus mobile data an 8MB ID photo was a long silent spinner. Large
// JPEG/PNG/WebP images are now downscaled/re-encoded via canvas first.
// PDFs and HEIC/HEIF are never touched (canvas cannot decode HEIC
// reliably), and the original file is kept whenever compression fails,
// is not needed, or would grow the file — a document must never get
// worse because we tried to shrink it.
//
// The output keeps the input MIME type, so the storage key extension and
// contentType the callers already resolved stay truthful.

export type UploadKind = "document" | "avatar";
export type UploadStage = "compressing" | "uploading";

export const DOCUMENT_MAX_EDGE = 1600;
export const AVATAR_MAX_EDGE = 512;
export const COMPRESS_QUALITY = 0.82;
// Below this size an already-in-bounds image is uploaded as-is: re-encoding
// would only cost quality (admin reads ID/license text) for no real saving.
export const SKIP_COMPRESS_BELOW_BYTES = 350 * 1024;

const COMPRESSIBLE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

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

// Returns a smaller File, or the original file untouched when the type is
// not compressible, the image is already small, or anything fails.
export async function compressImageFile(
  file: File,
  mimeType: string,
  kind: UploadKind,
): Promise<File> {
  if (!isCompressibleImageType(mimeType)) return file;
  if (typeof document === "undefined") return file;
  const maxEdge = kind === "avatar" ? AVATAR_MAX_EDGE : DOCUMENT_MAX_EDGE;
  let decoded: Awaited<ReturnType<typeof decodeImage>> | null = null;
  try {
    decoded = await decodeImage(file);
    const target = scaledDimensions(decoded.width, decoded.height, maxEdge);
    if (!target.scaled && file.size <= SKIP_COMPRESS_BELOW_BYTES) return file;
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, mimeType, COMPRESS_QUALITY),
    );
    // toBlob may silently fall back to PNG for an unsupported type; only
    // accept an output that keeps the resolved MIME (key extension) and
    // is actually smaller than what the user picked.
    if (!blob || blob.type !== mimeType || blob.size >= file.size) return file;
    return new File([blob], file.name, {
      type: mimeType,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    decoded?.close();
  }
}

import { getSupabaseClient, isBackendConfigured } from "@/lib/backend";
import type { UploadKind, UploadStage } from "@/lib/image-compress";

export type { UploadKind, UploadStage };

// Supabase Storage (migration 2026-12-11): single private bucket, same keys
// as the old S3 layout. Policies in supabase/02_storage.sql enforce what the
// presigned-URL API routes used to. Error strings keep the
// `upload_url_failed:<status>` shape pages already classify.
const BUCKET = "fareshare-uploads";

function statusOf(error: unknown): number {
  const e = error as { status?: number; statusCode?: string } | null;
  if (typeof e?.status === "number") return e.status;
  const code = Number(e?.statusCode);
  return Number.isFinite(code) && code > 0 ? code : 500;
}

// The key extension must match the real file: uploads accept PDF/PNG/HEIC
// too, and a PDF stored under a ".jpg" key confuses the admin viewer and
// any later download. Unknown types fall back to jpg (camera default).
const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heic-sequence": "heic",
  "image/heif": "heif",
  "image/heif-sequence": "heif",
  "application/pdf": "pdf",
};

// The bucket allowlist (supabase/02_storage.sql). Inputs used to accept
// image/* with no client type check (avatar excepted), so a GIF/BMP/SVG/
// AVIF picked for a driver document, subscription proof, or student ID
// passed the picker, was rejected by the bucket, and surfaced only as a
// generic "try again" — the user retried the same file forever. Validate
// against the same list before uploading, with a message naming the
// formats that work.
export const DOCUMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
] as const;
export const DOCUMENT_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.pdf";
export const ID_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;
export const ID_IMAGE_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
export const AVATAR_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
// Extension tokens like DOCUMENT_ACCEPT/ID_IMAGE_ACCEPT: some Android
// pickers report an empty file.type, and without the tokens a valid
// JPG/PNG/WebP is not even selectable there.
export const AVATAR_ACCEPT =
  "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
};

// Some pickers report sequence variants for HEIC/HEIF bursts; the bucket
// only allows the base types, so normalize before checking/sending.
function normalizedMimeType(file: File): string {
  const type = file.type.toLowerCase();
  if (type === "image/heic-sequence") return "image/heic";
  if (type === "image/heif-sequence") return "image/heif";
  return type;
}

// The one MIME resolution every upload surface must share. Validation
// already fell back to the filename extension for empty file.type
// (some Android pickers), but the storage key, the sent contentType,
// and the stored metadata each re-derived from the raw file.type — so
// an empty-type "scan.pdf" passed validation, then uploaded PDF bytes
// under a .jpg key as image/jpeg and reached the admin as a broken
// document; an "image/heic-sequence" likewise got a .jpg key despite
// its normalized heic contentType. Resolve once here: normalized
// file.type when present, else the known extension's type, else ""
// (truly unknown — callers keep the historical image/jpeg fallback
// for camera files rather than falsely rejecting them).
export function resolvedUploadMimeType(file: File): string {
  const type = normalizedMimeType(file);
  if (type) return type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[ext] ?? "";
}

export function isAllowedUploadFile(
  file: File,
  allowed: readonly string[],
): boolean {
  const type = resolvedUploadMimeType(file);
  // Unknown/missing extension with empty type keeps the historical
  // pass-through (contentType falls back to image/jpeg) rather than
  // falsely rejecting a camera file.
  return type ? allowed.includes(type) : true;
}

// Object keys name private documents (student ID, driver licence,
// subscription/refund payment proofs) in the private bucket, so the
// unguessable part must come from WebCrypto, not Math.random (predictable
// PRNG, and only ~41 bits at 8 base36 chars) — same rule as boarding
// PINs (src/lib/boarding-pin.ts). 16 random bytes hex-encoded = 128 bits;
// DB CHECKs pin only the owner prefix and avatar_key <= 512 chars, so the
// longer suffix stays well inside every cap.
function randomObjectSuffix(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const buf = new Uint8Array(16);
    cryptoObj.getRandomValues(buf);
    return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  // WebCrypto unavailable (very old browser): keep uploads working rather
  // than blocking them; bucket policies still gate reads by owner/admin.
  return Math.random().toString(36).slice(2, 10);
}

export function verificationObjectKey(
  userId: string,
  kind: string,
  file: File,
): string {
  const ext = EXTENSION_BY_TYPE[resolvedUploadMimeType(file)] ?? "jpg";
  return `verifications/${userId}/${kind}-${Date.now()}-${randomObjectSuffix()}.${ext}`;
}

// A null client is not always a dead session: getSupabaseClient() also
// returns null when the backend IS configured but client initialization
// failed (backend.ts getSupabaseClient). Throwing 401 then makes every
// caller classify it as "session expired, sign in again" (vehicles,
// onboarding, profile, admin verifications all match
// upload_url_failed:(401|403) / download_url_failed:(401|403)), and the
// admin download path even clears the admin session state. A configured
// backend with no client is a connection failure (503), so callers show
// their generic retry message instead; only a truly unconfigured
// (preview) backend keeps the historical 401.
function nullClientStatus(): number {
  return isBackendConfigured() ? 503 : 401;
}

// What actually landed in storage. The key/mimeType/size can differ
// from the caller's provisional key and the picked file when the
// browser could not encode the requested type and the re-encode fell
// back to PNG (older Safari/WebKit WebP, issue #1403 review): callers
// must record THIS key (and metadata) in the DB and use it for orphan
// cleanup, never the provisional one.
export type UploadedVerificationFile = {
  key: string;
  mimeType: string;
  sizeBytes: number;
};

export async function uploadVerificationFile(
  file: File,
  key: string,
  options?: {
    kind?: UploadKind;
    onStage?: (stage: UploadStage) => void;
    // Fired with the actual key before the bytes go up, so a caller's
    // cleanup variable is already truthful if the upload response is
    // lost after the object landed.
    onActualKey?: (key: string) => void;
  },
): Promise<UploadedVerificationFile> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error(`upload_url_failed:${nullClientStatus()}`);
  const mimeType = resolvedUploadMimeType(file) || "image/jpeg";
  // Fail closed on anything outside the bucket allowlist instead of
  // uploading original bytes until storage rejects them (issue #1409
  // same-class audit): every caller validates first, so this only
  // fires on a bypass/bug. Same 422 shape as re-encode failure, so
  // callers show their existing generic upload copy.
  if (
    !["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"].includes(
      mimeType,
    )
  ) {
    throw new Error("upload_url_failed:422");
  }
  // Compress photos before they hit campus mobile data (issue #823) and
  // always re-encode compressible types so EXIF/GPS never uploads
  // (issue #1403; re-encode failure throws upload_url_failed:422).
  // HEIC/HEIF decode + re-encode to JPEG where the browser supports
  // HEIC decode and fail closed where it does not (issue #1409), so
  // their EXIF/GPS never uploads either; the actual-key machinery
  // below stores the JPEG under a truthful .jpg key/contentType.
  // PDF is rewritten metadata-free before upload (Info dict, XMP,
  // embedded files/JavaScript, actions — src/lib/pdf-sanitize.ts),
  // closing the last original-bytes path from issue #1409; an
  // unparseable or encrypted PDF fails closed with the same 422.
  let toUpload = file;
  let actualMimeType = mimeType;
  let actualKey = key;
  if (mimeType === "application/pdf") {
    options?.onStage?.("compressing");
    // Lazy-load like the image compressor: pdf-lib is heavy and only
    // an actual PDF upload should pay for the chunk.
    let sanitize: typeof import("@/lib/pdf-sanitize");
    try {
      sanitize = await import("@/lib/pdf-sanitize");
    } catch {
      throw new Error("upload_url_failed:503");
    }
    toUpload = await sanitize.sanitizePdfFile(file);
  } else if (
    ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"].includes(mimeType)
  ) {
    options?.onStage?.("compressing");
    // Lazy-load the compressor: upload.ts is imported for avatar URLs
    // by /home, /matches and the lobby, which never upload — a static
    // import put the whole re-encode path in their initial bundles
    // and tipped /home over its perf budget (PR #1407 review). The
    // chunk loads on first actual upload instead.
    let compress: typeof import("@/lib/image-compress");
    try {
      compress = await import("@/lib/image-compress");
    } catch {
      throw new Error("upload_url_failed:503");
    }
    toUpload = await compress.compressImageFile(
      file,
      mimeType,
      options?.kind ?? "document",
    );
    actualMimeType = toUpload.type || mimeType;
    // Truthful key + contentType for the actual bytes: a PNG fallback
    // must not land under the provisional .webp key as image/webp.
    if (actualMimeType !== mimeType) {
      actualKey = compress.keyWithImageExtension(key, actualMimeType);
    }
  }
  options?.onActualKey?.(actualKey);
  options?.onStage?.("uploading");
  const { error } = await supabase.storage.from(BUCKET).upload(actualKey, toUpload, {
    contentType: actualMimeType,
    upsert: false,
  });
  if (error) throw new Error(`upload_url_failed:${statusOf(error)}`);
  return { key: actualKey, mimeType: actualMimeType, sizeBytes: toUpload.size };
}

// Signed URLs live 300s (private documents must not become durable
// links). Long-lived surfaces that render an avatar from one (lobby,
// profile) must re-sign before expiry or the image breaks mid-session
// with no recovery until reload — refresh at 240s, keeping the TTL.
export const SIGNED_URL_TTL_SECONDS = 300;
export const AVATAR_URL_REFRESH_MS = 240_000;

export async function getVerificationDownloadUrl(key: string): Promise<string> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error(`download_url_failed:${nullClientStatus()}`);
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(key, SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) throw new Error(`download_url_failed:${statusOf(error)}`);
  return data.signedUrl;
}

// Best-effort orphan cleanup; never throws. Delete policy refuses
// referenced keys, so this stays fail-closed.
export async function deleteVerificationFile(key: string): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { error } = await supabase.storage.from(BUCKET).remove([key]);
    if (error) console.warn("delete_object_failed", statusOf(error));
  } catch (error) {
    console.warn("delete_object_failed", statusOf(error));
  }
}

export async function deleteAvatarFile(key: string): Promise<void> {
  return deleteVerificationFile(key);
}

export async function uploadAvatar(
  file: File,
  userId: string,
  options?: { onStage?: (stage: UploadStage) => void },
): Promise<string> {
  const ext = EXTENSION_BY_TYPE[resolvedUploadMimeType(file)] ?? "jpg";
  const key = `avatars/${userId}/avatar-${Date.now()}-${randomObjectSuffix()}.${ext}`;
  const uploaded = await uploadVerificationFile(file, key, {
    kind: "avatar",
    onStage: options?.onStage,
  });
  return uploaded.key;
}

export async function getAvatarUrl(key: string): Promise<string | null> {
  try {
    return await getVerificationDownloadUrl(key);
  } catch {
    return null;
  }
}

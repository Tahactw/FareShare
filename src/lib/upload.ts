import { getSupabaseClient } from "@/lib/backend";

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

export async function uploadVerificationFile(file: File, key: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("upload_url_failed:401");
  const { error } = await supabase.storage.from(BUCKET).upload(key, file, {
    contentType: file.type || "image/jpeg",
    upsert: false,
  });
  if (error) throw new Error(`upload_url_failed:${statusOf(error)}`);
}

export async function getVerificationDownloadUrl(key: string): Promise<string> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("download_url_failed:401");
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(key, 300);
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
    console.warn("delete_object_failed", error);
  }
}

export async function deleteAvatarFile(key: string): Promise<void> {
  return deleteVerificationFile(key);
}

export async function uploadAvatar(file: File, userId: string): Promise<string> {
  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const key = `avatars/${userId}/avatar-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  await uploadVerificationFile(file, key);
  return key;
}

/**
 * Re-host a Google profile photo in our private bucket so lobby/sonar/
 * profile keep rendering through the existing signed-URL avatar_key path.
 * Best-effort by design: a photo failure must never block sign-in or the
 * student-ID onboarding. Only Google's image hosts are fetched.
 */
export async function importGoogleAvatar(
  avatarUrl: string | null | undefined,
  userId: string,
): Promise<string | null> {
  if (!avatarUrl) return null;
  try {
    const parsed = new URL(avatarUrl);
    if (
      parsed.protocol !== "https:" ||
      !(parsed.hostname === "googleusercontent.com" ||
        parsed.hostname.endsWith(".googleusercontent.com"))
    ) {
      return null;
    }
    const response = await fetch(parsed.toString(), { credentials: "omit" });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!["image/jpeg", "image/png", "image/webp"].includes(blob.type)) {
      return null;
    }
    if (blob.size === 0 || blob.size > 10 * 1024 * 1024) return null;
    const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
    const file = new File([blob], `google-avatar.${ext}`, { type: blob.type });
    return await uploadAvatar(file, userId);
  } catch {
    return null;
  }
}

export async function getAvatarUrl(key: string): Promise<string | null> {
  try {
    return await getVerificationDownloadUrl(key);
  } catch {
    return null;
  }
}

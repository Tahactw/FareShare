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

export async function getAvatarUrl(key: string): Promise<string | null> {
  try {
    return await getVerificationDownloadUrl(key);
  } catch {
    return null;
  }
}

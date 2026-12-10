export async function uploadVerificationFile(
  file: File,
  key: string,
): Promise<void> {
  const res = await fetch("/api/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, contentType: file.type || "image/jpeg" }),
  });
  if (!res.ok) throw new Error(`upload_url_failed:${res.status}`);
  const { url } = (await res.json()) as { url: string };
  const put = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": file.type || "image/jpeg" },
    body: file,
  });
  if (!put.ok) throw new Error("upload_failed");
}

export async function getVerificationDownloadUrl(
  key: string,
): Promise<string> {
  const res = await fetch("/api/download-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
  });
  if (!res.ok) throw new Error(`download_url_failed:${res.status}`);
  const { url } = (await res.json()) as { url: string };
  return url;
}

// Best-effort orphan cleanup: deletes the just-uploaded file when the
// verification-submission insert fails, so it does not linger in S3 with no
// row referencing it. Never throws — cleanup must never mask the original
// insert error (the caller shows the honest stage error either way).
export async function deleteVerificationFile(key: string): Promise<void> {
  try {
    const res = await fetch("/api/delete-object", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    });
    if (!res.ok) {
      console.warn("delete_object_failed", res.status);
    }
  } catch (error) {
    console.warn("delete_object_failed", error);
  }
}

// Best-effort orphan cleanup for a just-uploaded avatar whose profile save
// failed; never throws.
export async function deleteAvatarFile(key: string): Promise<void> {
  try {
    const res = await fetch("/api/delete-object", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    });
    if (!res.ok) {
      console.warn("delete_object_failed", res.status);
    }
  } catch (error) {
    console.warn("delete_object_failed", error);
  }
}

// Profile photos (Taha, 2026-12-10): same presigned flow, avatars/ prefix.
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

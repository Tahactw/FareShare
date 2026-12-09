export async function uploadVerificationFile(
  file: File,
  key: string,
): Promise<void> {
  const res = await fetch("/api/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, contentType: file.type || "image/jpeg" }),
  });
  if (!res.ok) throw new Error("upload_url_failed");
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
  if (!res.ok) throw new Error("download_url_failed");
  const { url } = (await res.json()) as { url: string };
  return url;
}

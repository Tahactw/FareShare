import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getServerSession, isSessionAdmin } from "@/lib/server-auth";

// Round 13: the route used to mint a presigned GET URL for ANY verification
// key, with no session check — anyone could read another student's ID or
// driving licence. Now only the document owner or an admin may download it.
export async function POST(request: Request) {
  const bucket = process.env.BUCKET_NAME;
  const region = process.env.BUCKET_REGION ?? "eu-north-1";
  if (!bucket) {
    return NextResponse.json({ error: "storage_not_configured" }, { status: 503 });
  }
  const session = await getServerSession(request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as {
    key?: string;
  } | null;
  const key = body?.key ?? "";
  const match = /^(?:verifications|avatars)\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_.-]+$/.exec(key);
  if (!match) {
    return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  }
  const isOwner = match[1] === session.userId;
  // Profile photos are shown to fellow students (trip card + lobby), so
  // any signed-in session may read an avatars/ key. Verification documents
  // stay owner-or-admin only.
  if (!key.startsWith("avatars/") && !isOwner && !(await isSessionAdmin(session))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const s3 = new S3Client({ region });
  const url = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: 300 },
  );
  return NextResponse.json({ url });
}

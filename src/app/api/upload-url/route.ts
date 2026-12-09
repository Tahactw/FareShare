import { NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getServerSession } from "@/lib/server-auth";

// Round 13: the route used to mint a presigned PUT URL for ANY key matching
// the pattern, with no session check — anyone could overwrite another
// student's verification document. Now the key's user segment must equal the
// signed-in session user, and the content type is allow-listed.
const ALLOWED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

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
    contentType?: string;
  } | null;
  const key = body?.key ?? "";
  const match = /^verifications\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_.-]+$/.exec(key);
  if (!match) {
    return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  }
  if (match[1] !== session.userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const contentType = body?.contentType ?? "image/jpeg";
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    return NextResponse.json({ error: "invalid_content_type" }, { status: 400 });
  }
  const s3 = new S3Client({ region });
  const url = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
    }),
    { expiresIn: 300 },
  );
  return NextResponse.json({ url, key });
}

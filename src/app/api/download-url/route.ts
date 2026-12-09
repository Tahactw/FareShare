import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export async function POST(request: Request) {
  const bucket = process.env.BUCKET_NAME;
  const region = process.env.BUCKET_REGION ?? "eu-north-1";
  if (!bucket) {
    return NextResponse.json({ error: "storage_not_configured" }, { status: 503 });
  }
  const body = (await request.json().catch(() => null)) as {
    key?: string;
  } | null;
  const key = body?.key ?? "";
  if (!/^verifications\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(key)) {
    return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  }
  const s3 = new S3Client({ region });
  const url = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: 300 },
  );
  return NextResponse.json({ url });
}

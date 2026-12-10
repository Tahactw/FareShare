import { NextResponse } from "next/server";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  getServerSession,
  verificationKeyReference,
} from "@/lib/server-auth";

// Orphan cleanup: deletes a verification file whose submission insert failed
// (profile / vehicles, stage "insert"). Only the document owner may delete,
// and only under their own verifications/<userId>/ prefix — same auth shape
// as /api/upload-url. Never called when a submission row references the key:
// on profile-stage failure the row exists, so the file must stay.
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
  const match = /^verifications\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_.-]+$/.exec(key);
  if (!match) {
    return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  }
  if (match[1] !== session.userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  // Never delete a key a submission row references — covers a direct API
  // call against a pending/approved document and the ambiguous insert
  // failure (row committed, client saw an error). Fail closed on "unknown".
  const reference = await verificationKeyReference(session, key);
  if (reference === "referenced") {
    return NextResponse.json({ error: "key_referenced" }, { status: 409 });
  }
  if (reference === "unknown") {
    return NextResponse.json(
      { error: "reference_check_failed" },
      { status: 503 },
    );
  }
  const s3 = new S3Client({ region });
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  return NextResponse.json({ deleted: true });
}

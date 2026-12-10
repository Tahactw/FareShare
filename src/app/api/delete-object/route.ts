import { NextResponse } from "next/server";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  avatarKeyReference,
  getServerSession,
  verificationKeyReference,
} from "@/lib/server-auth";

// Orphan cleanup: deletes a verification file whose submission insert failed
// (profile / vehicles, stage "insert") or an avatar whose profile save failed.
// Only the owner may delete, and only under their own verifications/<userId>/
// or avatars/<userId>/ prefix — same auth shape as /api/upload-url.
// verifications/ keys are checked against verification_submissions.s3_object_key;
// avatars/ keys against user_profiles.avatar_key. The avatar check also guards
// the TOCTOU case where the profile update committed but the client saw a
// network error: the route returns 409 and keeps the live avatar.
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
  const match =
    /^(?:verifications|avatars)\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_.-]+$/.exec(key);
  if (!match) {
    return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  }
  if (match[1] !== session.userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  // Never delete a referenced key: verifications/ keys are checked against
  // verification_submissions.s3_object_key and avatars/ keys against
  // user_profiles.avatar_key. This covers direct API calls against a
  // pending/approved document or live avatar and ambiguous writes that
  // committed despite a client error. For avatars, the TOCTOU case where the
  // profile update committed but the client saw a network error returns 409,
  // keeping the live avatar. Fail closed on "unknown".
  const reference = await (key.startsWith("avatars/")
    ? avatarKeyReference(session, key)
    : verificationKeyReference(session, key));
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

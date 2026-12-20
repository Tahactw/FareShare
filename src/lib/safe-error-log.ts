// Safe console logging for caught backend errors (issue #1356).
// Raw Supabase/storage error objects can carry request details,
// object keys and user data into the browser console on a shared
// device, so callers log a fixed tag plus this status/code only —
// never the error object itself or its message body, which can
// embed keys, URLs or PII. Same pattern as statusOf() in upload.ts,
// extended with the PostgREST/Postgres error code when present.
export function errorCode(error: unknown): number | string {
  const e = error as {
    status?: number;
    statusCode?: string;
    code?: unknown;
  } | null;
  if (typeof e?.status === "number") return e.status;
  const status = Number(e?.statusCode);
  if (Number.isFinite(status) && status > 0) return status;
  if (typeof e?.code === "string" && /^[A-Za-z0-9_]{1,32}$/.test(e.code)) {
    return e.code;
  }
  return "unknown";
}

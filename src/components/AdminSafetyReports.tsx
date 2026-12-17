"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getDb, isBackendConfigured } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { ShieldAlert } from "lucide-react";

// Gemini 3.1 Pro (2026-12-17): placement below subscriptions on
// /admin/verifications, title/copy/labels below are its calls.
// Safety reports + data_request rows previously had no admin surface
// and no status path at all, despite /safety promising manual review.

type ReportStatus = "open" | "investigating" | "resolved" | "dismissed";
type ReportRow = {
  id: string;
  trip_id: string | null;
  reporter_id: string;
  reported_user_id: string | null;
  category: string;
  severity: string;
  description: string;
  status: ReportStatus;
  resolution_note: string | null;
  created_at: string;
  reporterName: string;
  reportedName: string | null;
};

const CATEGORY_LABELS: Record<string, string> = {
  no_show: "عدم حضور",
  unsafe_driving: "قيادة خطرة",
  harassment: "مضايقة",
  fare_dispute: "خلاف على الأجرة",
  vehicle_mismatch: "العربية مختلفة",
  other: "حاجة تانية",
  data_request: "طلب بيانات (حذف / تصدير)",
};
const SEVERITY_LABELS: Record<string, string> = {
  low: "منخفضة",
  medium: "متوسطة",
  high: "عالية",
  critical: "حرجة",
};
const STATUS_LABELS: Record<ReportStatus, string> = {
  open: "مفتوح",
  investigating: "قيد الفحص",
  resolved: "تم الحل",
  dismissed: "مرفوض",
};

const dateFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeStyle: "short",
});

// Counts/years in Arabic-Indic numerals, matching the rest of the
// Arabic copy (٥٠٠ حرف، ٣٠ ثانية) instead of Latin digits.
function arNum(value: number): string {
  return String(value).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
}

/** Count includes data requests, so the neutral «حالة» covers both. */
function waitingCaseLabel(count: number, capped = false): string {
  if (capped) return `${arNum(count)}+ حالة مستنية`;
  if (count === 1) return "حالة واحدة مستنية";
  if (count === 2) return "حالتين مستنيين";
  if (count >= 3 && count <= 10) return `${arNum(count)} حالات مستنية`;
  return `${arNum(count)} حالة مستنية`;
}

export default function AdminSafetyReports() {
  const headingId = useId();
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  // Note drawer: resolving/dismissing opens it; note optional except
  // data_request resolve (DB guard enforces; UI mirrors it).
  const [closing, setClosing] = useState<{
    id: string;
    to: "resolved" | "dismissed";
  } | null>(null);
  const [note, setNote] = useState("");
  const loadSeqRef = useRef(0);
  const identityEpochRef = useRef(0);
  const actionLockRef = useRef<symbol | null>(null);
  const acquireAction = () => {
    if (actionLockRef.current !== null) return null;
    const token = Symbol("admin-safety-action");
    actionLockRef.current = token;
    return token;
  };
  const releaseAction = (token: symbol) => {
    if (actionLockRef.current === token) actionLockRef.current = null;
  };

  useAuthIdentityInvalidation(() => {
    identityEpochRef.current += 1;
    loadSeqRef.current += 1;
    actionLockRef.current = null;
    setRows([]);
    setOpenCount(null);
    setClosing(null);
    setNote("");
    setBusyId(null);
    setFeedback(null);
    setError(null);
  });

  const load = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    const silentBlocked = () => silent && actionLockRef.current !== null;
    const db = getDb();
    if (!db) {
      if (isBackendConfigured()) {
        if (!silent) {
          setError("مقدرناش نحمّل بلاغات الأمان وطلبات البيانات. حدّث الصفحة وجرّب تاني.");
          setLoading(false);
        }
        return;
      }
      if (!silent) {
        setRows([
          {
            id: "preview-report-1",
            trip_id: null,
            reporter_id: "preview-user",
            reported_user_id: null,
            category: "data_request",
            severity: "medium",
            description: "عايز نسخة من بياناتي.",
            status: "open",
            resolution_note: null,
            created_at: new Date().toISOString(),
            reporterName: "طالب تجريبي",
            reportedName: null,
          },
        ]);
        setOpenCount(1);
        setLoading(false);
      }
      return;
    }
    // Actionable only, oldest first; exact count keeps the pill honest
    // past the 100 cap (AdminDriverSubscriptions pattern).
    const [rowsResult, countResult] = await Promise.all([
      db
        .from("safety_reports")
        .select(
          "id, trip_id, reporter_id, reported_user_id, category, severity, description, status, resolution_note, created_at",
        )
        .in("status", ["open", "investigating"])
        .order("created_at", { ascending: true })
        .limit(100),
      db
        .from("safety_reports")
        .select("id", { count: "exact", head: true })
        .in("status", ["open", "investigating"]),
    ]);
    if (stale() || silentBlocked()) return;
    if (rowsResult.error) {
      if (!silent) {
        setError("مقدرناش نحمّل بلاغات الأمان وطلبات البيانات. حدّث الصفحة وجرّب تاني.");
        setLoading(false);
      }
      return;
    }
    const reports = (rowsResult.data ?? []) as Array<
      Omit<ReportRow, "reporterName" | "reportedName">
    >;
    const names = new Map<string, string>();
    const uniqueIds = [
      ...new Set(
        reports.flatMap((r) =>
          r.reported_user_id
            ? [r.reporter_id, r.reported_user_id]
            : [r.reporter_id],
        ),
      ),
    ];
    for (let i = 0; i < uniqueIds.length; i += 50) {
      const { data: profiles, error: namesError } = await db
        .from("user_profiles")
        .select("user_id, full_name, faculty")
        .in("user_id", uniqueIds.slice(i, i + 50));
      if (namesError) break;
      for (const p of (profiles ?? []) as Array<{
        user_id: string;
        full_name: string | null;
        faculty: string | null;
      }>) {
        names.set(
          p.user_id,
          [p.full_name ?? "طالب", p.faculty].filter(Boolean).join(" · "),
        );
      }
    }
    if (stale() || silentBlocked()) return;
    setOpenCount(countResult.error ? null : (countResult.count ?? null));
    setRows(
      reports.map((r) => ({
        ...r,
        reporterName: names.get(r.reporter_id) ?? "طالب",
        reportedName: r.reported_user_id
          ? (names.get(r.reported_user_id) ?? "طالب")
          : null,
      })),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent refresh like the other admin queues: 30s visible-tab poll
  // + focus/visibility, never while a triage action owns the queue or
  // the note drawer is open (typed note must not be wiped).
  useEffect(() => {
    if (loading) return;
    let refreshInFlight = false;
    const refreshSilently = () => {
      if (
        refreshInFlight ||
        document.visibilityState !== "visible" ||
        actionLockRef.current !== null ||
        closing !== null
      ) {
        return;
      }
      refreshInFlight = true;
      void load(true).finally(() => {
        refreshInFlight = false;
      });
    };
    const intervalId = window.setInterval(refreshSilently, 30_000);
    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") refreshSilently();
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [loading, load, closing]);

  async function transition(row: ReportRow, to: ReportStatus) {
    const db = getDb();
    if (!db) return; // preview: no-op
    const token = acquireAction();
    if (!token) return;
    const epoch = identityEpochRef.current;
    setBusyId(row.id);
    setError(null);
    setFeedback(null);
    try {
      const patch: Record<string, unknown> = { status: to };
      if (to === "resolved" || to === "dismissed") {
        patch.resolution_note = note.trim() || null;
      }
      // Status-guarded update: 0 rows = someone else already moved it.
      const { data, error: updateError } = await db
        .from("safety_reports")
        .update(patch)
        .eq("id", row.id)
        .eq("status", row.status)
        .select("id");
      if (epoch !== identityEpochRef.current) return;
      if (updateError) {
        setError(
          updateError.message.includes("data_request_note_required")
            ? "طلب البيانات لازم تكتب إيه اللي اتعمل قبل ما تقفله."
            : "مقدرناش نحدّث حالة البلاغ. حاول تاني.",
        );
        return;
      }
      if (!data || data.length === 0) {
        setError("حالة البلاغ اتغيرت من مكان تاني. حدّث القايمة.");
        void load(true);
        return;
      }
      setClosing(null);
      setNote("");
      setFeedback(
        to === "investigating"
          ? "البلاغ بقى قيد الفحص."
          : to === "resolved"
            ? "البلاغ اتقفل: تم الحل."
            : "البلاغ اترفض واتقفل.",
      );
      loadSeqRef.current += 1; // in-flight silent snapshot must not resurrect
      void load(true);
    } finally {
      releaseAction(token);
      if (epoch === identityEpochRef.current) setBusyId(null);
    }
  }

  const closingRow = closing ? rows.find((r) => r.id === closing.id) : null;
  const noteRequired =
    closing?.to === "resolved" && closingRow?.category === "data_request";

  return (
    <section aria-labelledby={headingId} className="fs-card space-y-4 rounded-[20px] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="flex items-center gap-2 text-[20px] font-bold leading-snug text-[var(--fs-text)]">
            <ShieldAlert aria-hidden="true" className="h-5 w-5 text-[var(--fs-brand-text)]" strokeWidth={2.4} />
            بلاغات الأمان وطلبات البيانات
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
            البلاغات وطلبات البيانات المفتوحة وقيد الفحص مترتبة من
            الأقدم للأحدث — راجعها وحدّث حالتها أول بأول.
          </p>
        </div>
        {!loading && (
          <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--fs-orange-soft)] px-3 py-1.5 text-[12px] font-bold tabular-nums text-[var(--fs-brand-text)]">
            {waitingCaseLabel(
              openCount ?? rows.length,
              openCount === null && rows.length >= 100,
            )}
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-2xl border border-[rgba(220,38,38,0.35)] bg-[var(--fs-c-danger-bg)] p-4 text-[14px] font-semibold leading-relaxed text-[var(--fs-danger)]">
          {error}
        </p>
      )}
      {feedback && (
        <p role="status" className="rounded-2xl border border-[var(--fs-success-border,var(--fs-border-subtle))] bg-[var(--fs-success-bg)] p-4 text-[14px] font-semibold leading-relaxed text-[var(--fs-success-text)]">
          {feedback}
        </p>
      )}

      {loading ? (
        <p
          role="status"
          aria-busy="true"
          className="py-6 text-center text-[14px] text-[var(--fs-text-muted)]"
        >
          بنحمّل البلاغات وطلبات البيانات…
        </p>
      ) : rows.length === 0 ? (
        openCount !== 0 ? (
          <p className="py-6 text-center text-[14px] font-semibold text-[var(--fs-text-muted)]">
            {openCount !== null
              ? `لسه فيه ${waitingCaseLabel(openCount)} — حدّث عشان تشوف اللي بعدها.`
              : "مش متأكدين إن القايمة فاضية — حدّث عشان تتأكد."}
          </p>
        ) : (
          <p className="py-6 text-center text-[14px] font-semibold text-[var(--fs-text-muted)]">
            مفيش بلاغات أو طلبات بيانات مفتوحة أو قيد الفحص دلوقتي.
          </p>
        )
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const isData = row.category === "data_request";
            const urgent = row.severity === "high" || row.severity === "critical";
            return (
              <li
                key={row.id}
                className={`rounded-[20px] border p-4 ${
                  isData || urgent
                    ? "border-[rgba(255,150,5,0.55)] bg-[var(--fs-orange-soft)]"
                    : "border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)]"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[var(--fs-surface-1)] px-3 py-1 text-[12px] font-bold text-[var(--fs-text)]">
                    {CATEGORY_LABELS[row.category] ?? `نوع غير معروف (${row.category})`}
                  </span>
                  <span
                    className={`rounded-full px-3 py-1 text-[12px] font-bold ${
                      urgent
                        ? "bg-[var(--fs-c-danger-bg)] text-[var(--fs-danger)]"
                        : "bg-[var(--fs-surface-1)] text-[var(--fs-text-muted)]"
                    }`}
                  >
                    {SEVERITY_LABELS[row.severity] ?? `خطورة غير معروفة (${row.severity})`}
                  </span>
                  <span className="rounded-full bg-[var(--fs-surface-1)] px-3 py-1 text-[12px] font-bold text-[var(--fs-text-muted)]">
                    {STATUS_LABELS[row.status] ?? "حالة غير معروفة"}
                  </span>
                  <time
                    dateTime={row.created_at}
                    className="text-[12px] tabular-nums text-[var(--fs-text-subtle)]"
                  >
                    {dateFormatter.format(new Date(row.created_at))}
                  </time>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--fs-text)]">
                  {row.description}
                </p>
                <p className="mt-2 text-[13px] text-[var(--fs-text-muted)]">
                  من: {row.reporterName}
                  {row.reportedName ? ` · عن: ${row.reportedName}` : ""}
                  {row.trip_id ? " · مرتبط برحلة" : ""}
                </p>

                {closing?.id === row.id ? (
                  <div className="mt-4 space-y-3">
                    <textarea
                      aria-label={
                        isData && closing.to === "resolved"
                          ? "إيه اللي اتعمل في طلب البيانات (١٠٠٠ حرف بالكتير)"
                          : isData
                            ? "سبب رفض طلب البيانات (اختياري، ١٠٠٠ حرف بالكتير)"
                            : "ملحوظة قفل البلاغ (اختياري، ١٠٠٠ حرف بالكتير)"
                      }
                      value={note}
                      onChange={(e) => setNote(e.target.value.slice(0, 1000))}
                      maxLength={1000}
                      rows={3}
                      placeholder={
                        isData && closing.to === "resolved"
                          ? "اكتب إيه اللي اتعمل بره السيستم (مثلاً: تم تصدير البيانات وإرسالها أو تم حذف الحساب يدوياً) — ١٠٠٠ حرف بالكتير..."
                          : isData
                            ? "سبب رفض طلب البيانات (اختياري)…"
                            : "ملحوظة القفل (اختياري)…"
                      }
                      className="w-full rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] p-3 text-[14px] text-[var(--fs-text)]"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyId !== null || (noteRequired && !note.trim())}
                        aria-busy={busyId === row.id}
                        aria-label={`${closing.to === "resolved" ? (isData ? "تأكيد تنفيذ طلب بيانات" : "تأكيد حل بلاغ") : isData ? "رفض طلب بيانات" : "رفض بلاغ"} ${row.reporterName}`}
                        onClick={() => void transition(row, closing.to)}
                        className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-60"
                      >
                        {closing.to === "resolved"
                          ? isData
                            ? "تأكيد تنفيذ الطلب"
                            : "تأكيد الحل"
                          : isData
                            ? "رفض الطلب"
                            : "رفض البلاغ"}
                      </button>
                      <button
                        type="button"
                        disabled={busyId !== null}
                        aria-label={`إلغاء قفل ${isData ? "طلب بيانات" : "بلاغ"} ${row.reporterName}`}
                        onClick={() => {
                          setClosing(null);
                          setNote("");
                        }}
                        className="tap flex h-[52px] items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-5 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.97] disabled:opacity-50"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {row.status === "open" && (
                      <button
                        type="button"
                        disabled={busyId !== null}
                        aria-busy={busyId === row.id}
                        aria-label={`بدء فحص ${isData ? "طلب بيانات" : "بلاغ"} ${row.reporterName}`}
                        onClick={() => void transition(row, "investigating")}
                        className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-60"
                      >
                        بدء الفحص
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId !== null}
                      aria-label={`${isData ? "تأكيد تنفيذ طلب بيانات" : "تأكيد حل بلاغ"} ${row.reporterName}`}
                      onClick={() => {
                        setClosing({ id: row.id, to: "resolved" });
                        setNote("");
                      }}
                      className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-4 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.97] disabled:opacity-50"
                    >
                      {isData ? "تأكيد تنفيذ الطلب" : "تأكيد الحل"}
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      aria-label={`${isData ? "رفض طلب بيانات" : "رفض بلاغ"} ${row.reporterName}`}
                      onClick={() => {
                        setClosing({ id: row.id, to: "dismissed" });
                        setNote("");
                      }}
                      className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl border border-[rgba(220,38,38,0.35)] bg-[var(--fs-surface-1)] px-4 text-[15px] font-bold text-[var(--fs-danger)] transition active:scale-[0.97] disabled:opacity-50"
                    >
                      {isData ? "رفض الطلب" : "رفض البلاغ"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

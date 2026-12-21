"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getDb, isBackendConfigured } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import { AdminQueueOps } from "@/components/AdminQueueOps";
import {
  cursorFilter,
  isUrgentSafetyReport,
  matchesQueueSearch,
  mergeQueueRows,
  refreshQueueRows,
  queueStats,
  sortSafetyTriageRows,
} from "@/lib/admin-queue";
import { ShieldAlert } from "lucide-react";
import { useToast } from "@/components/Toast";
import {
  capCodePoints,
  stripInvisibleControlsMultiline,
} from "@/lib/invisible-controls";

// Gemini 3.1 Pro (2026-12-17): placement below subscriptions on
// /admin/verifications, title/copy/labels below are its calls.
// Safety reports + data_request rows previously had no admin surface
// and no status path at all, despite /safety promising manual review.

type ReportStatus = "open" | "investigating" | "resolved" | "dismissed";
// Issue #797: the queue itself and the DB triage guard already exist;
// this filter adds the missing triage views (incl. closed reports, so
// resolved/dismissed states and their audit note stay inspectable and
// a closed report can be reopened, which the DB guard already allows).
type ReportFilter = "actionable" | ReportStatus;
const FILTERS: Array<{ id: ReportFilter; label: string; statuses: ReportStatus[] }> = [
  { id: "actionable", label: "محتاج إجراء", statuses: ["open", "investigating"] },
  { id: "open", label: "مفتوح", statuses: ["open"] },
  { id: "investigating", label: "قيد الفحص", statuses: ["investigating"] },
  { id: "resolved", label: "تم الحل", statuses: ["resolved"] },
  { id: "dismissed", label: "مرفوض", statuses: ["dismissed"] },
];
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
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  reporterName: string;
  reportedName: string | null;
  reviewerName: string | null;
  tripLabel: string | null;
};

const CATEGORY_LABELS: Record<string, string> = {
  no_show: "عدم حضور",
  unsafe_driving: "قيادة خطرة",
  harassment: "مضايقة",
  fare_dispute: "خلاف على الأجرة",
  vehicle_mismatch: "العربية مختلفة",
  other: "حاجة تانية",
  data_request: "طلب بيانات (حذف / تصدير)",
  sos: "SOS من داخل الرحلة",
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

// Report times are read against Cairo campus operations; pin the zone
// like the rest of the app instead of trusting the admin device TZ.
const dateFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Cairo",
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
  const [filter, setFilter] = useState<ReportFilter>("actionable");
  const filterRef = useRef<ReportFilter>("actionable");
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [olderThan24h, setOlderThan24h] = useState<number | null>(null);
  const [queueQuery, setQueueQuery] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMorePage, setHasMorePage] = useState(false);
  // Exact total for the CURRENT filter (head count in load): hasMore
  // and the queue stats derive from it like the sibling admin
  // queues. hasMorePage alone lied after exhaustion — the 30s
  // silent refresh re-set it from the full first page, resurrecting
  // a dead load-more button; stats total was exact only for the
  // actionable filter. Null (count error / not loaded yet) falls
  // back to hasMorePage / loaded count.
  const [filterCount, setFilterCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Issue #936 slice 3: success confirmations go to the global Toast.
  const toast = useToast();
  // Note drawer: resolving/dismissing opens it; note optional except
  // data_request resolve (DB guard enforces; UI mirrors it).
  const [closing, setClosing] = useState<{
    id: string;
    to: "resolved" | "dismissed";
  } | null>(null);
  const [note, setNote] = useState("");
  const loadSeqRef = useRef(0);
  // loadMore token: cursor pagination had no epoch/seq guard, so a
  // page resolving after an account switch or a filter-tab switch
  // (tabs stay enabled during loadMore) merged old rows into the
  // new view. Invalidation and filter switches bump this; only the
  // current token commits or clears loadingMore.
  const loadMoreSeqRef = useRef(0);
  // FIFO-stream cursor for loadMore: rows merge the FIFO page with
  // the urgent stream, so the merged tail can be a recent SOS far
  // past the FIFO page — cursoring from it skipped every middle
  // report between the FIFO tail and that SOS. Track the FIFO
  // stream's own tail, tagged with its filter (closed views page
  // desc, actionable asc); cleared on invalidation/filter switch.
  const fifoCursorRef = useRef<{
    filter: ReportFilter;
    created_at: string;
    id: string;
  } | null>(null);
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
    setQueueQuery("");
    loadMoreSeqRef.current += 1;
    fifoCursorRef.current = null;
    setLoadingMore(false);
    filterRef.current = "actionable";
    setFilter("actionable");
    setOpenCount(null);
    setFilterCount(null);
    setClosing(null);
    setNote("");
    setBusyId(null);
    setError(null);
  });

  const load = useCallback(async (silent = false, forFilter?: ReportFilter): Promise<boolean> => {
    const activeFilter = forFilter ?? filterRef.current;
    const statuses =
      FILTERS.find((f) => f.id === activeFilter)?.statuses ??
      FILTERS[0].statuses;
    const closedView =
      activeFilter === "resolved" || activeFilter === "dismissed";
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
        return false;
      }
      if (!silent) {
        setRows(
          statuses.includes("open")
            ? [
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
            reviewed_by: null,
            reviewed_at: null,
            created_at: new Date().toISOString(),
            reporterName: "طالب تجريبي",
            reportedName: null,
            reviewerName: null,
            tripLabel: null,
          },
              ]
            : [],
        );
        setOpenCount(1);
        setLoading(false);
      }
      return true;
    }
    // Actionable views oldest first (triage order); closed views newest
    // first (audit order). The pill count always tracks actionable work,
    // exact past the 100 cap (AdminDriverSubscriptions pattern).
    // Urgent stream (SOS / high / critical, actionable only): fetched
    // alongside the FIFO page so a new SOS from a live trip is never
    // buried behind 100 older low reports; merged deduped below and
    // pinned first at display time (sortSafetyTriageRows). Load-more
    // cursors from the FIFO stream alone (fifoCursorRef), never the
    // merged tail, so urgent rows cannot skip middle reports.
    const [rowsResult, urgentResult, countResult, olderResult, filterCountResult] =
      await Promise.all([
      db
        .from("safety_reports")
        .select(
          "id, trip_id, reporter_id, reported_user_id, category, severity, description, status, resolution_note, reviewed_by, reviewed_at, created_at",
        )
        .in("status", statuses)
        .order("created_at", { ascending: !closedView })
        .order("id", { ascending: !closedView })
        .limit(100),
      closedView
        ? Promise.resolve({ data: [], error: null })
        : db
            .from("safety_reports")
            .select(
              "id, trip_id, reporter_id, reported_user_id, category, severity, description, status, resolution_note, reviewed_by, reviewed_at, created_at",
            )
            .in("status", statuses)
            .or("category.eq.sos,severity.in.(high,critical)")
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(100),
      db
        .from("safety_reports")
        .select("id", { count: "exact", head: true })
        .in("status", ["open", "investigating"]),
      // Exact SLA count: actionable longer than 24h (issue #946).
      db
        .from("safety_reports")
        .select("id", { count: "exact", head: true })
        .in("status", ["open", "investigating"])
        .lt(
          "created_at",
          new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        ),
      // Exact total for the current filter view: hasMore/stats
      // derive from it (see filterCount state). A failed count
      // leaves it null and the page-full fallback applies.
      db
        .from("safety_reports")
        .select("id", { count: "exact", head: true })
        .in("status", statuses),
    ]);
    if (stale() || silentBlocked()) return true;
    if (rowsResult.error) {
      if (!silent) {
        setError("مقدرناش نحمّل بلاغات الأمان وطلبات البيانات. حدّث الصفحة وجرّب تاني.");
        setLoading(false);
      }
      return true;
    }
    type RawReport = Omit<
      ReportRow,
      "reporterName" | "reportedName" | "reviewerName" | "tripLabel"
    >;
    const fifoReports = (rowsResult.data ?? []) as RawReport[];
    // A failed urgent stream must not blank the queue: the FIFO page
    // still renders (urgent rows already loaded stay via refresh merge).
    const urgentReports = (
      urgentResult.error ? [] : (urgentResult.data ?? [])
    ) as RawReport[];
    const reports = mergeQueueRows(
      [],
      [...fifoReports, ...urgentReports],
      closedView ? "desc" : "asc",
    );
    const names = new Map<string, string>();
    const uniqueIds = [
      ...new Set(
        reports.flatMap((r) =>
          [r.reporter_id, r.reported_user_id, r.reviewed_by].filter(
            (id): id is string => Boolean(id),
          ),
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
    // Trip inspection without leaving the queue: destination, departure
    // and trip status only (no participant/contact details). A failed
    // lookup degrades to the generic "linked trip" label, never blocks
    // triage.
    const tripLabels = new Map<string, string>();
    const tripIds = [
      ...new Set(
        reports
          .map((r) => r.trip_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    for (let i = 0; i < tripIds.length; i += 50) {
      const { data: trips, error: tripsError } = await db
        .from("trips")
        .select("id, destination_label, departure_window_start, status")
        .in("id", tripIds.slice(i, i + 50));
      if (tripsError) break;
      for (const t of (trips ?? []) as Array<{
        id: string;
        destination_label: string | null;
        departure_window_start: string | null;
        status: string | null;
      }>) {
        tripLabels.set(
          t.id,
          [
            t.destination_label ? `رحلة إلى ${t.destination_label}` : "رحلة مرتبطة",
            t.departure_window_start
              ? dateFormatter.format(new Date(t.departure_window_start))
              : null,
            t.status ? `حالة الرحلة: ${t.status}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        );
      }
    }
    if (stale() || silentBlocked()) return true;
    setOpenCount(countResult.error ? null : (countResult.count ?? null));
    setOlderThan24h(olderResult.error ? null : (olderResult.count ?? null));
    setFilterCount(
      filterCountResult.error ? null : (filterCountResult.count ?? null),
    );
    setHasMorePage(fifoReports.length >= 100);
    // Seed the FIFO cursor from this page's tail. A silent refresh
    // must not regress a cursor loadMore already advanced past the
    // first page, so it only seeds when none exists for this filter
    // (e.g. the queue grew past 100 since the first load).
    if (
      !silent ||
      fifoCursorRef.current === null ||
      fifoCursorRef.current.filter !== activeFilter
    ) {
      const tail = fifoReports[fifoReports.length - 1];
      fifoCursorRef.current = tail
        ? { filter: activeFilter, created_at: tail.created_at, id: tail.id }
        : null;
    }
    const enriched = reports.map((r) => ({
        ...r,
        reporterName: names.get(r.reporter_id) ?? "طالب",
        reportedName: r.reported_user_id
          ? (names.get(r.reported_user_id) ?? "طالب")
          : null,
        reviewerName: r.reviewed_by
          ? (names.get(r.reviewed_by) ?? "مشرف")
          : null,
        tripLabel: r.trip_id ? (tripLabels.get(r.trip_id) ?? null) : null,
      }));
    // Silent refresh merges the fresh first page into loaded cursor
    // pages so pagination does not collapse every 30s (#946), and
    // prunes reports triaged elsewhere instead of leaving ghosts.
    const fifoIds = new Set(fifoReports.map((r) => r.id));
    const urgentIds = new Set(urgentReports.map((r) => r.id));
    setRows((current) =>
      silent
        ? refreshQueueRows(
            current,
            [
              // Urgent stream FIRST: refreshQueueRows decides a row
              // by the first stream whose inStream matches, and every
              // urgent row also matches the FIFO stream. With FIFO
              // first, its bounded comparison kept a beyond-the-page
              // SOS forever after another admin resolved it (ghost
              // pinned on top). Urgent first prunes only urgent rows
              // and never by the bounded comparison (its order key
              // differs); an exhaustive urgent page drops resolved
              // ghosts. Omitted when the urgent query errored, so an
              // error-empty page cannot prune loaded urgent rows —
              // the FIFO stream then keeps them past its bound.
              ...(closedView || urgentResult.error
                ? []
                : [
                    {
                      fresh: enriched.filter((r) => urgentIds.has(r.id)),
                      inStream: (r: ReportRow) =>
                        statuses.includes(r.status) &&
                        isUrgentSafetyReport(r),
                      pruneBounded: false,
                    },
                  ]),
              {
                fresh: enriched.filter((r) => fifoIds.has(r.id)),
                direction: closedView ? "desc" : "asc",
                inStream: (r) => statuses.includes(r.status),
              },
            ],
            closedView ? "desc" : "asc",
          )
        : enriched,
    );
    setLoading(false);
    return true;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent refresh like the other admin queues: 30s visible-tab poll
  // + focus/visibility, never while a triage action owns the queue or
  // the note drawer is open (typed note must not be wiped).
  // Shared poller (#939): 30s healthy cadence, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume on
  // online/visible/focus; skipped while a triage action owns the
  // queue or the note drawer is open.
  usePolling(() => load(true), {
    intervalMs: 30_000,
    enabled: !loading,
    refreshOnFocus: true,
    canRun: () => actionLockRef.current === null && closing === null,
  });

  async function transition(row: ReportRow, to: ReportStatus) {
    const db = getDb();
    if (!db) return; // preview: no-op
    const token = acquireAction();
    if (!token) return;
    const epoch = identityEpochRef.current;
    setBusyId(row.id);
    setError(null);
    try {
      const patch: Record<string, unknown> = { status: to };
      if (to === "resolved" || to === "dismissed") {
        patch.resolution_note =
          stripInvisibleControlsMultiline(note).trim() || null;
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
      toast.success(
        to === "investigating"
          ? row.status === "resolved" || row.status === "dismissed"
            ? "البلاغ اتفتح تاني وبقى قيد الفحص."
            : "البلاغ بقى قيد الفحص."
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


  // Cursor pagination beyond the first 100 (issue #946): keyset on
  // (created_at, id) in the current view's direction, merged deduped.
  async function loadMore() {
    const db = getDb();
    if (!db || loadingMore || actionLockRef.current !== null) return;
    const statuses =
      FILTERS.find((f) => f.id === filterRef.current)?.statuses ??
      FILTERS[0].statuses;
    const closedView =
      filterRef.current === "resolved" || filterRef.current === "dismissed";
    const cursor = fifoCursorRef.current;
    if (!cursor || cursor.filter !== filterRef.current) return;
    const epoch = identityEpochRef.current;
    const seq = ++loadMoreSeqRef.current;
    const forFilter = filterRef.current;
    const stale = () =>
      epoch !== identityEpochRef.current || seq !== loadMoreSeqRef.current ||
      filterRef.current !== forFilter;
    setLoadingMore(true);
    try {
      const { data, error: pageError } = await db
        .from("safety_reports")
        .select(
          "id, trip_id, reporter_id, reported_user_id, category, severity, description, status, resolution_note, reviewed_by, reviewed_at, created_at",
        )
        .in("status", statuses)
        .or(cursorFilter(cursor, closedView ? "desc" : "asc"))
        .order("created_at", { ascending: !closedView })
        .order("id", { ascending: !closedView })
        .limit(100);
      if (pageError) throw pageError;
      const reports = (data ?? []) as Array<
        Omit<
          ReportRow,
          "reporterName" | "reportedName" | "reviewerName" | "tripLabel"
        >
      >;
      if (stale()) return;
      setHasMorePage(reports.length >= 100);
      const tail = reports[reports.length - 1];
      if (tail) {
        fifoCursorRef.current = {
          filter: forFilter,
          created_at: tail.created_at,
          id: tail.id,
        };
      }
      const names = new Map<string, string>();
      const uniqueIds = [
        ...new Set(
          reports.flatMap((r) =>
            [r.reporter_id, r.reported_user_id, r.reviewed_by].filter(
              (id): id is string => Boolean(id),
            ),
          ),
        ),
      ];
      for (let i = 0; i < uniqueIds.length; i += 50) {
        const { data: profiles, error: namesError } = await db
          .from("user_profiles")
          .select("user_id, full_name, faculty")
          .in("user_id", uniqueIds.slice(i, i + 50));
        if (namesError) break;
        for (const profile of (profiles ?? []) as Array<{
          user_id: string;
          full_name: string | null;
          faculty: string | null;
        }>) {
          names.set(
            profile.user_id,
            [profile.full_name ?? "طالب", profile.faculty]
              .filter(Boolean)
              .join(" · "),
          );
        }
      }
      const enriched = reports.map((r) => ({
        ...r,
        reporterName: names.get(r.reporter_id) ?? "طالب",
        reportedName: r.reported_user_id
          ? (names.get(r.reported_user_id) ?? "طالب")
          : null,
        reviewerName: r.reviewed_by
          ? (names.get(r.reviewed_by) ?? "مشرف")
          : null,
        // Trip label is display-only; the card falls back gracefully
        // for cursor pages (full enrichment runs on refresh).
        tripLabel: null,
      }));
      if (stale()) return;
      setRows((current) =>
        mergeQueueRows(current, enriched, closedView ? "desc" : "asc"),
      );
    } catch {
      if (!stale()) setError("مقدرناش نحمّل اللي بعده. جرّب تاني.");
    } finally {
      if (seq === loadMoreSeqRef.current) setLoadingMore(false);
    }
  }

  const searchedRows = rows.filter((r) =>
    matchesQueueSearch(queueQuery, [
      r.reporterName,
      r.reportedName,
      r.category,
      r.description,
      r.status,
    ]),
  );
  // Actionable display: urgent (SOS / high / critical) first, oldest
  // within each group; closed views keep newest-first audit order.
  const visibleRows =
    filter === "resolved" || filter === "dismissed"
      ? searchedRows
      : sortSafetyTriageRows(searchedRows);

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
            راجع البلاغات وطلبات البيانات حسب حالتها — الحالات الطارئة
            والمهمة فوق خالص بالترتيب من الأقدم، وباقي البلاغات تحتها من
            الأقدم، والمقفول من الأحدث عشان تراجع قراره.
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

      <div
        role="group"
        aria-label="تصفية البلاغات حسب الحالة"
        className="flex flex-wrap gap-2"
      >
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            disabled={busyId !== null || closing !== null || loading}
            onClick={() => {
              if (f.id === filter) return;
              filterRef.current = f.id;
              setFilter(f.id);
              setFilterCount(null);
              fifoCursorRef.current = null;
              loadMoreSeqRef.current += 1;
              setLoadingMore(false);
              setRows([]);
              setError(null);
              setLoading(true);
              void load(false, f.id);
            }}
            className={`tap flex min-h-[44px] items-center justify-center rounded-full px-4 text-[13px] font-bold transition active:scale-[0.97] disabled:opacity-50 ${
              filter === f.id
                ? "bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)]"
                : "border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] text-[var(--fs-text)]"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <AdminQueueOps
        stats={queueStats(rows, filterCount)}
        olderThan24h={olderThan24h}
        query={queueQuery}
        onQueryChange={setQueueQuery}
        searchLabel="ابحث بالاسم أو نوع البلاغ"
        hasMore={
          filterCount !== null ? filterCount > rows.length : hasMorePage
        }
        loadingMore={loadingMore}
        onLoadMore={() => void loadMore()}
      />

      {error && (
        <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--fs-danger)_35%,transparent)] bg-[var(--fs-c-danger-bg)] p-4 text-[14px] font-semibold leading-relaxed text-[var(--fs-danger)]">
          {error}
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
        filter !== "actionable" ? (
          <p className="py-6 text-center text-[14px] font-semibold text-[var(--fs-text-muted)]">
            مفيش بلاغات أو طلبات بيانات في الحالة دي دلوقتي.
          </p>
        ) : openCount !== 0 ? (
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
          {visibleRows.map((row) => {
            const isData = row.category === "data_request";
            const urgent = row.severity === "high" || row.severity === "critical";
            return (
              <li
                key={row.id}
                className={`rounded-[20px] border p-4 ${
                  isData || urgent
                    ? "border-[color-mix(in_srgb,var(--fs-brand)_55%,transparent)] bg-[var(--fs-orange-soft)]"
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
                </p>
                {row.trip_id && (
                  <p className="mt-1 text-[13px] text-[var(--fs-text-muted)]">
                    {row.tripLabel ?? "مرتبط برحلة"}
                  </p>
                )}
                {(row.resolution_note || row.reviewed_at) && (
                  <div className="mt-3 rounded-2xl bg-[var(--fs-surface-1)] p-3 text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
                    {row.resolution_note && (
                      <p className="whitespace-pre-wrap">
                        ملحوظة القفل: {row.resolution_note}
                      </p>
                    )}
                    {row.reviewed_at && (
                      <p className="mt-1">
                        آخر مراجعة
                        {row.reviewerName ? ` بواسطة ${row.reviewerName}` : ""}{" "}
                        ·{" "}
                        <time dateTime={row.reviewed_at}>
                          {dateFormatter.format(new Date(row.reviewed_at))}
                        </time>
                      </p>
                    )}
                  </div>
                )}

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
                      onChange={(e) =>
                        // Cap by code points (1000), leaving IME
                        // composition alone; composition end caps it.
                        setNote(
                          (e.nativeEvent as InputEvent).isComposing
                            ? e.target.value
                            : capCodePoints(e.target.value, 1000),
                        )
                      }
                      onCompositionEnd={(e) =>
                        setNote(capCodePoints(e.currentTarget.value, 1000))
                      }
                      rows={3}
                      placeholder={
                        isData && closing.to === "resolved"
                          ? "اكتب إيه اللي اتعمل بره السيستم (مثلاً: تم تصدير البيانات وإرسالها أو تم حذف الحساب يدوياً) — ١٠٠٠ حرف بالكتير..."
                          : isData
                            ? "سبب رفض طلب البيانات (اختياري)…"
                            : "ملحوظة القفل (اختياري)…"
                      }
                      className="w-full rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-2)] p-3 text-[14px] text-[var(--fs-text)] outline-none transition placeholder:text-[var(--fs-text-muted)] focus:border-[var(--fs-danger)]"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={
                          busyId !== null ||
                          (noteRequired &&
                            !stripInvisibleControlsMultiline(note).trim())
                        }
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
                ) : row.status === "resolved" || row.status === "dismissed" ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      aria-busy={busyId === row.id}
                      aria-label={`إعادة فتح ${isData ? "طلب بيانات" : "بلاغ"} ${row.reporterName}`}
                      onClick={() => void transition(row, "investigating")}
                      className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-4 text-[15px] font-bold text-[var(--fs-text)] transition active:scale-[0.97] disabled:opacity-50"
                    >
                      إعادة الفتح للفحص
                    </button>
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
                      className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl border border-[color-mix(in_srgb,var(--fs-danger)_35%,transparent)] bg-[var(--fs-surface-1)] px-4 text-[15px] font-bold text-[var(--fs-danger)] transition active:scale-[0.97] disabled:opacity-50"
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

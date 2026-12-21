"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Copy, ReceiptText, Share2 } from "lucide-react";
import { getDb, isBackendConfigured } from "@/lib/backend";
import { useToast } from "@/components/Toast";
import {
  copyTextToClipboard,
  isShareAbortError,
  isShareInProgressError,
} from "@/lib/clipboard";
import { cursorFilter } from "@/lib/admin-queue";
import {
  SUBSCRIPTION_HISTORY_COLUMNS,
  historyCoverageLabel,
  historyDate,
  historyIsConfirmed,
  historyMoney,
  historyMonthLabel,
  historyStatus,
  mergeHistoryRows,
  receiptReference,
  receiptText,
  type HistoryTone,
  type SubscriptionHistoryRow,
} from "@/lib/subscription-history";

const PAGE_SIZE = 12;

const toneClasses: Record<HistoryTone, string> = {
  success:
    "border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]",
  warning: "border-transparent bg-[var(--fs-orange-soft)] text-[var(--fs-warning)]",
  danger: "border-transparent bg-[color-mix(in_srgb,var(--fs-danger)_10%,transparent)] text-[var(--fs-danger)]",
  neutral:
    "border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-text-muted)]",
};

/** Preview-only seed (unconfigured backend) so design review sees history. */
function previewRows(): SubscriptionHistoryRow[] {
  const now = new Date();
  const month = (offset: number) => {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return {
      coverage: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`,
      start: d,
      end: new Date(d.getFullYear(), d.getMonth() + 1, 1),
    };
  };
  const current = month(0);
  const previous = month(-1);
  const older = month(-2);
  const base = {
    amount_egp: 200,
    rejection_reason: null,
    cancel_requested_at: null,
    refund_amount_egp: null,
    refund_days_remaining: null,
    refund_sent_at: null,
    cancelled_at: null,
  };
  return [
    {
      ...base,
      id: "preview-history-current",
      status: "active",
      submitted_at: current.start.toISOString(),
      reviewed_at: current.start.toISOString(),
      starts_at: current.start.toISOString(),
      expires_at: current.end.toISOString(),
      coverage_month: current.coverage,
      created_at: current.start.toISOString(),
    },
    {
      ...base,
      id: "preview-history-previous",
      status: "expired",
      submitted_at: previous.start.toISOString(),
      reviewed_at: previous.start.toISOString(),
      starts_at: previous.start.toISOString(),
      expires_at: previous.end.toISOString(),
      coverage_month: previous.coverage,
      created_at: previous.start.toISOString(),
    },
    {
      ...base,
      id: "preview-history-rejected",
      status: "rejected",
      rejection_reason: "صورة الإيصال مش واضحة",
      submitted_at: older.start.toISOString(),
      reviewed_at: older.start.toISOString(),
      starts_at: null,
      expires_at: null,
      coverage_month: older.coverage,
      created_at: older.start.toISOString(),
    },
  ];
}

/**
 * «سجل الاشتراك والمدفوعات» (issue #934): every subscription cycle the
 * driver ever opened, newest first, with a copyable/shareable receipt
 * per confirmed cycle. Own rows only (RLS own-or-admin + explicit
 * user_id filter + explicit safe columns). A load failure is an error
 * with retry, never «no payments». Receipts expand inline so closing
 * one returns the driver to the exact same scroll position.
 */
export default function DriverSubscriptionHistory({
  userId,
}: {
  userId: string;
}) {
  const headingId = useId();
  const toast = useToast();
  // Preview (unconfigured backend only) seeds synchronously so the
  // load effect never setStates synchronously.
  const [rows, setRows] = useState<SubscriptionHistoryRow[]>(() =>
    isBackendConfigured() ? [] : previewRows(),
  );
  const [total, setTotal] = useState<number | null>(() =>
    isBackendConfigured() ? null : previewRows().length,
  );
  const [loading, setLoading] = useState(
    () => isBackendConfigured() && getDb() !== null,
  );
  const [loadFailed, setLoadFailed] = useState(
    () => isBackendConfigured() && getDb() === null,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  // loadMore token + synchronous in-flight guard: offset paging by
  // rows.length skipped a cycle whenever a new one was inserted
  // between pages (focus refresh merges it, offsets shift), a stale
  // exact count overwrote the fresher refresh total, and a rejected
  // fetch left loadingMore true forever. Keyset cursor below plus
  // these guards close all three.
  const loadMoreSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const sharingReceiptRef = useRef(false);

  const loadFirst = useCallback(
    (silent = false) => {
      const seq = ++loadSeqRef.current;
      if (!isBackendConfigured()) return Promise.resolve(); // preview seed
      const db = getDb();
      // Configured-but-uninitialized client: initial state already
      // carries the honest load error (see useState initializers).
      if (!db) return Promise.resolve();
      return db
        .from("driver_subscriptions")
        .select(SUBSCRIPTION_HISTORY_COLUMNS, { count: "exact" })
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(0, PAGE_SIZE - 1)
        .then((result) => {
          if (seq !== loadSeqRef.current) return;
          if (result.error) {
            // Error is not zero payments; a silent refresh keeps the
            // history already on screen and the next focus retries.
            if (!silent) setLoadFailed(true);
          } else {
            setLoadFailed(false);
            const page = (result.data ??
              []) as unknown as SubscriptionHistoryRow[];
            setRows((existing) =>
              silent ? mergeHistoryRows(existing, page) : page,
            );
            setTotal(result.count ?? page.length);
          }
          setLoading(false);
        });
    },
    [userId],
  );

  // The page keys this component by userId, so an identity change
  // remounts with empty state — the previous driver's money history
  // never lingers under the new account.
  useEffect(() => {
    void loadFirst(false);
  }, [loadFirst]);

  // Admin confirm/reject/refund-sent while the page is open: silent
  // first-page refresh on focus/visibility return, merged so loaded
  // pages and the open receipt keep their place.
  useEffect(() => {
    let inFlight = false;
    const refresh = () => {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      void Promise.resolve(loadFirst(true)).finally(() => {
        inFlight = false;
      });
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadFirst]);

  async function loadMore() {
    if (loadingMoreRef.current) return;
    const cursor = rows[rows.length - 1];
    const db = getDb();
    if (!cursor || !db) {
      setMoreFailed(true);
      return;
    }
    loadingMoreRef.current = true;
    const seq = ++loadMoreSeqRef.current;
    const seqAtClick = loadSeqRef.current;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      // Exact count rides its own query: count on the cursor query
      // would count only rows after the cursor, not the history.
      const [result, countResult] = await Promise.all([
        db
          .from("driver_subscriptions")
          .select(SUBSCRIPTION_HISTORY_COLUMNS)
          .eq("user_id", userId)
          .or(cursorFilter(cursor, "desc"))
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(0, PAGE_SIZE - 1),
        db
          .from("driver_subscriptions")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId),
      ]);
      if (result.error) {
        setMoreFailed(true);
      } else {
        const page = (result.data ??
          []) as unknown as SubscriptionHistoryRow[];
        // Keyset page merges safely even if a refresh landed since
        // the click (dedup by id); its exact count may predate that
        // refresh, so only a still-current count replaces total.
        setRows((existing) => mergeHistoryRows(existing, page));
        if (seqAtClick === loadSeqRef.current) {
          setTotal(countResult.error ? total : (countResult.count ?? total));
        }
      }
    } catch {
      setMoreFailed(true);
    } finally {
      if (seq === loadMoreSeqRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }

  async function copyReceipt(row: SubscriptionHistoryRow) {
    // Shared chain (clipboard API + legacy fallback): clipboard-only
    // failed outright in in-app webviews, and the old error told the
    // driver to select receipt text that is not shown anywhere.
    if (await copyTextToClipboard(receiptText(row))) {
      setCopiedId(row.id);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 2500);
      toast.success("الإيصال اتنسخ");
    } else {
      toast.error("مقدرناش ننسخ الإيصال — جرّب تاني");
    }
  }

  async function shareReceipt(row: SubscriptionHistoryRow) {
    // Busy guard (ShareTripButton pattern): a double-tap while the
    // sheet is open rejects the second share with InvalidStateError,
    // and the copy fallback below must not fire behind the open sheet.
    if (sharingReceiptRef.current) return;
    sharingReceiptRef.current = true;
    try {
      const text = receiptText(row);
      if (navigator.share) {
        try {
          await navigator.share({ title: "إيصال اشتراك فير شير", text });
          return;
        } catch (shareError) {
          // Dismissing the share sheet (AbortError) is the user's
          // choice: stay silent, never copy instead. Any other share
          // failure (NotAllowedError, …) falls through to copying so
          // the receipt still gets out — the
          // onboarding / family-link / trip-invite share pattern.
          // Name-based check (lib/clipboard): older webviews throw
          // plain Error objects, not DOMException. A sheet already
          // open elsewhere (InvalidStateError) is silent too —
          // never copy behind it.
          if (
            isShareAbortError(shareError) ||
            isShareInProgressError(shareError)
          ) {
            return;
          }
        }
      }
      await copyReceipt(row);
    } finally {
      sharingReceiptRef.current = false;
    }
  }

  const hasMore = total !== null && rows.length < total;

  return (
    <section
      className="fs-card rounded-[20px] p-4"
      aria-labelledby={headingId}
    >
      <div className="flex items-center justify-between gap-3">
        <h2
          id={headingId}
          className="flex items-center gap-2 text-[16px] font-bold leading-6"
        >
          <ReceiptText className="h-5 w-5 text-[var(--fs-brand-text)]" strokeWidth={2} aria-hidden="true" />
          سجل الاشتراك والمدفوعات
        </h2>
        {total !== null && total > 0 ? (
          <span className="shrink-0 text-[12px] font-semibold tabular-nums text-[var(--fs-text-muted)]">
            {rows.length} من {total}
          </span>
        ) : null}
      </div>

      {loading ? (
        <div role="status" aria-busy="true" aria-label="بنحمّل سجل مدفوعاتك" className="mt-3 space-y-2">
          <div aria-hidden="true" className="fs-skel h-16 rounded-2xl" />
          <div aria-hidden="true" className="fs-skel h-16 rounded-2xl" />
        </div>
      ) : loadFailed ? (
        <div className="mt-3">
          <p role="alert" className="text-sm leading-6 text-[var(--fs-text-muted)]">
            مقدرناش نحمّل سجل مدفوعاتك دلوقتي — ده مش معناه إن مفيش
            مدفوعات. اتأكد من النت وحاول تاني.
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadFirst(false);
            }}
            className="tap mt-3 flex min-h-[48px] items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-5 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
          >
            حاول تاني
          </button>
        </div>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-sm leading-6 text-[var(--fs-text-muted)]">
          لسه مفيش أي دورة اشتراك متسجلة على حسابك. أول ما تدفع
          وتتأكد، هتلاقي الإيصال هنا.
        </p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-[var(--fs-border-subtle)]">
            {rows.map((row) => {
              const status = historyStatus(row);
              const confirmed = historyIsConfirmed(row);
              const expanded = expandedId === row.id;
              return (
                <li key={row.id} className="py-3 first:pt-1 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[14px] font-bold leading-5">
                        اشتراك {historyMonthLabel(row)}
                      </p>
                      <p className="mt-0.5 text-[12px] leading-5 tabular-nums text-[var(--fs-text-muted)]">
                        {historyCoverageLabel(row)}
                      </p>
                    </div>
                    <div className="shrink-0 text-left">
                      <p className="text-[15px] font-black leading-5 tabular-nums">
                        {historyMoney(row.amount_egp)}
                      </p>
                      <span
                        className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[11px] font-black leading-4 ${toneClasses[status.tone]}`}
                      >
                        {status.label}
                      </span>
                    </div>
                  </div>

                  <dl className="mt-1.5 space-y-0.5 text-[12px] leading-5 tabular-nums text-[var(--fs-text-muted)]">
                    <div className="flex flex-wrap gap-x-1.5">
                      <dt className="font-semibold">الإيصال:</dt>
                      <dd>
                        {row.submitted_at
                          ? `اترفع يوم ${historyDate(row.submitted_at)}`
                          : "لسه ما اترفعش"}
                      </dd>
                    </div>
                    {row.reviewed_at ? (
                      <div className="flex flex-wrap gap-x-1.5">
                        <dt className="font-semibold">
                          {row.status === "rejected" ? "المراجعة:" : "تأكيد الدفع:"}
                        </dt>
                        <dd>{historyDate(row.reviewed_at)}</dd>
                      </div>
                    ) : null}
                    {row.refund_amount_egp !== null ? (
                      <div className="flex flex-wrap gap-x-1.5">
                        <dt className="font-semibold">الاسترداد:</dt>
                        <dd>
                          {historyMoney(row.refund_amount_egp)}
                          {row.refund_days_remaining !== null
                            ? ` عن ${row.refund_days_remaining} يوم باقي`
                            : ""}
                          {row.refund_sent_at
                            ? ` — اتبعت يوم ${historyDate(row.refund_sent_at)}`
                            : " — لسه ما اتبعتش"}
                        </dd>
                      </div>
                    ) : null}
                    {row.status === "rejected" && row.rejection_reason ? (
                      <div className="flex flex-wrap gap-x-1.5">
                        <dt className="font-semibold">سبب الرفض:</dt>
                        <dd>{row.rejection_reason}</dd>
                      </div>
                    ) : null}
                  </dl>

                  {confirmed ? (
                    <>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpandedId(expanded ? null : row.id)}
                        className="tap mt-2 flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--fs-border)] px-3.5 text-[13px] font-bold transition active:scale-[0.985]"
                      >
                        {expanded ? "اقفل الإيصال" : "شوف الإيصال"}
                        <ChevronDown
                          className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`}
                          strokeWidth={2.2}
                          aria-hidden="true"
                        />
                      </button>
                      {expanded ? (
                        <div className="mt-2 rounded-2xl border border-dashed border-[var(--fs-border)] bg-[var(--fs-bg)] p-3.5">
                          <p className="text-[13px] font-black">
                            إيصال اشتراك سائق — فير شير
                          </p>
                          <dl className="mt-2 space-y-1 text-[12.5px] leading-5 tabular-nums">
                            <div className="flex justify-between gap-3">
                              <dt className="text-[var(--fs-text-muted)]">المرجع</dt>
                              <dd dir="ltr" className="font-bold">{receiptReference(row)}</dd>
                            </div>
                            <div className="flex justify-between gap-3">
                              <dt className="text-[var(--fs-text-muted)]">الشهر</dt>
                              <dd className="font-bold">{historyMonthLabel(row)}</dd>
                            </div>
                            <div className="flex justify-between gap-3">
                              <dt className="text-[var(--fs-text-muted)]">المبلغ</dt>
                              <dd className="font-black">{historyMoney(row.amount_egp)}</dd>
                            </div>
                            <div className="flex justify-between gap-3">
                              <dt className="text-[var(--fs-text-muted)]">التغطية</dt>
                              <dd className="text-left font-semibold">{historyCoverageLabel(row)}</dd>
                            </div>
                            <div className="flex justify-between gap-3">
                              <dt className="text-[var(--fs-text-muted)]">تأكيد الدفع</dt>
                              <dd className="font-semibold">{historyDate(row.reviewed_at)}</dd>
                            </div>
                            {row.refund_amount_egp !== null ? (
                              <div className="flex justify-between gap-3">
                                <dt className="text-[var(--fs-text-muted)]">الاسترداد</dt>
                                <dd className="text-left font-semibold">
                                  {historyMoney(row.refund_amount_egp)}
                                  {row.refund_sent_at
                                    ? ` — اتبعت ${historyDate(row.refund_sent_at)}`
                                    : " — لسه ما اتبعتش"}
                                </dd>
                              </div>
                            ) : null}
                          </dl>
                          <p className="mt-2 border-t border-[var(--fs-border-subtle)] pt-2 text-[12px] font-bold leading-5 text-[var(--fs-success-text)]">
                            من غير عمولة على الرحلات — الأجرة كاش من الركاب
                            وكلها للسائق.
                          </p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => void copyReceipt(row)}
                              className="tap flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[image:var(--fs-brand-grad)] px-4 text-[13px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
                            >
                              {copiedId === row.id ? (
                                <Check className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                              ) : (
                                <Copy className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                              )}
                              {copiedId === row.id ? "اتنسخ" : "انسخ الإيصال"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void shareReceipt(row)}
                              className="tap flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--fs-border)] px-4 text-[13px] font-bold transition active:scale-[0.985]"
                            >
                              <Share2 className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                              شارك الإيصال
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {moreFailed ? (
            <p role="alert" className="mt-3 text-[12.5px] font-semibold leading-5 text-[var(--fs-danger)]">
              مقدرناش نحمّل باقي السجل — اللي باين فوق زي ما هو، وحاول
              تاني.
            </p>
          ) : null}
          {hasMore ? (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              className="tap mt-3 flex min-h-[48px] w-full items-center justify-center rounded-2xl border border-[var(--fs-border)] px-5 font-bold transition active:scale-[0.985] disabled:opacity-60"
            >
              {loadingMore ? "بنحمّل…" : "عرض المزيد من السجل"}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

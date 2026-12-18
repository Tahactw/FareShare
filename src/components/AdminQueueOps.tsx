"use client";

// Operational strip for the admin queues (issue #946): queue age/SLA
// indicators, in-queue search over loaded rows, and cursor
// "load more" beyond the first page. Copy is Egyptian Arabic like
// the rest of the admin page.

import { formatQueueAge, type QueueStats } from "@/lib/admin-queue";

function arNum(value: number): string {
  return String(value).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
}

export function AdminQueueOps({
  stats,
  olderThan24h,
  query,
  onQueryChange,
  searchLabel,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  stats: QueueStats;
  /** Exact >24h count from a head-count query; null = unknown. */
  olderThan24h: number | null;
  query: string;
  onQueryChange: (value: string) => void;
  searchLabel: string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  const sla = olderThan24h ?? stats.loadedOlderThan24h;
  return (
    <div className="space-y-2">
      <p className="text-[13px] leading-relaxed tabular-nums text-[var(--fs-text-muted)]">
        في القايمة {arNum(stats.total)} · الظاهر {arNum(stats.loaded)} ·
        أقدم طلب {formatQueueAge(stats.oldestAgeMs)} · عدّى عليه أكتر من
        يوم: {arNum(sla)}
        {olderThan24h === null && stats.loaded < stats.total
          ? " (من اللي اتحمّل بس)"
          : ""}
      </p>
      <div className="flex gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={searchLabel}
          aria-label={searchLabel}
          className="min-h-[44px] min-w-0 flex-1 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-4 text-[14px] text-[var(--fs-text)]"
        />
        {hasMore && (
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="tap flex min-h-[44px] shrink-0 items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 text-[14px] font-bold text-[var(--fs-text)] transition active:scale-[0.97] disabled:opacity-50"
          >
            {loadingMore ? "بنحمّل…" : "حمّل اللي بعده"}
          </button>
        )}
      </div>
    </div>
  );
}

// Shared admin-queue helpers (issue #946): cursor pagination merge,
// age/SLA indicators, and in-queue search over loaded rows.
//
// Queues are FIFO (created_at, id). Pages are fetched with a keyset
// cursor on (created_at, id) so items beyond the first page are
// reachable with no duplicates and no drops, even when many rows
// share a timestamp. Merging a page (or a silent-refresh first page)
// into loaded rows dedupes by id and restores FIFO order.

export interface QueueRow {
  id: string;
  created_at: string;
}

export function compareQueueRows(a: QueueRow, b: QueueRow): number {
  const byTime = a.created_at.localeCompare(b.created_at);
  return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
}

/** Merge pages/refreshes into loaded rows: dedupe by id, FIFO order. */
export function mergeQueueRows<T extends QueueRow>(
  existing: T[],
  incoming: T[],
  direction: "asc" | "desc" = "asc",
): T[] {
  const byId = new Map<string, T>();
  for (const row of existing) byId.set(row.id, row);
  for (const row of incoming) byId.set(row.id, row);
  const merged = [...byId.values()].sort(compareQueueRows);
  return direction === "desc" ? merged.reverse() : merged;
}


export interface QueueRefreshStream<T extends QueueRow> {
  /** Fresh first page for one query stream, in query order. */
  fresh: T[];
  /** Page size the fresh page was fetched with (default 100). */
  pageSize?: number;
  direction?: "asc" | "desc";
  /** Whether a loaded row belongs to this stream's query. */
  inStream: (row: T) => boolean;
  /**
   * Set false when the stream orders by a different key than
   * (created_at, id): only an exhaustive (< pageSize) fresh page
   * prunes then, never the bounded comparison.
   */
  pruneBounded?: boolean;
}

/**
 * Silent-refresh merge that also PRUNES resolved rows. Plain
 * mergeQueueRows only unions, so a row resolved elsewhere (another
 * admin tab/device) stayed as a ghost card forever — for a refund
 * cancellation that card still instructs an out-of-band InstaPay
 * send, inviting a second refund. Per stream: an exhaustive fresh
 * page (< pageSize) drops every loaded stream row absent from it; a
 * full page drops absent rows at or before its last row (they would
 * have appeared in the first page) and keeps cursor-loaded rows
 * beyond it, so pagination does not collapse (#946).
 */
export function refreshQueueRows<T extends QueueRow>(
  existing: T[],
  streams: Array<QueueRefreshStream<T>>,
  direction: "asc" | "desc" = "asc",
): T[] {
  const freshById = new Map<string, T>();
  for (const stream of streams) {
    for (const row of stream.fresh) freshById.set(row.id, row);
  }
  const kept = existing.filter((row) => {
    if (freshById.has(row.id)) return false; // replaced by fresh copy
    for (const stream of streams) {
      if (!stream.inStream(row)) continue;
      const pageSize = stream.pageSize ?? 100;
      if (stream.fresh.length < pageSize) return false;
      if (stream.pruneBounded === false) return true;
      const last = stream.fresh[stream.fresh.length - 1];
      const cmp = compareQueueRows(row, last);
      return (stream.direction ?? "asc") === "asc" ? cmp > 0 : cmp < 0;
    }
    // Belongs to no refreshed stream (e.g. stale filter): drop.
    return false;
  });
  return mergeQueueRows(kept, [...freshById.values()], direction);
}

/**
 * PostgREST `or` filter for rows strictly after the cursor row in
 * FIFO order: (created_at, id) > (cursor.created_at, cursor.id).
 * For newest-first queues pass direction "desc" for strictly before.
 */
export function cursorFilter(
  cursor: QueueRow,
  direction: "asc" | "desc" = "asc",
): string {
  const op = direction === "asc" ? "gt" : "lt";
  return (
    `created_at.${op}.${cursor.created_at},` +
    `and(created_at.eq.${cursor.created_at},id.${op}.${cursor.id})`
  );
}

export interface QueueStats {
  /** Exact total from the count query, or loaded count if unknown. */
  total: number;
  loaded: number;
  /** Age of the oldest loaded row in ms (FIFO first page = oldest). */
  oldestAgeMs: number | null;
  /** Loaded rows older than 24h (exact total comes from count query). */
  loadedOlderThan24h: number;
}

export const SLA_MS = 24 * 60 * 60 * 1000;

export function queueStats(
  rows: QueueRow[],
  totalCount: number | null,
  nowMs: number = Date.now(),
): QueueStats {
  let oldest = Number.POSITIVE_INFINITY;
  let older = 0;
  for (const row of rows) {
    const t = Date.parse(row.created_at);
    if (Number.isNaN(t)) continue;
    if (t < oldest) oldest = t;
    if (nowMs - t > SLA_MS) older += 1;
  }
  return {
    total: totalCount ?? rows.length,
    loaded: rows.length,
    oldestAgeMs: oldest === Number.POSITIVE_INFINITY ? null : nowMs - oldest,
    loadedOlderThan24h: older,
  };
}

/** Egyptian Arabic age label, e.g. «من ٣ ساعات» / «من يومين». */
export function formatQueueAge(ageMs: number | null): string {
  if (ageMs === null || ageMs < 0) return "—";
  const ar = (n: number) =>
    String(n).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 1) return "دلوقتي";
  if (minutes < 60) return `من ${ar(minutes)} دقيقة`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `من ${ar(hours)} ساعة`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "من يوم" : `من ${ar(days)} يوم`;
}

/** Case-insensitive substring search over the given text fields. */
export function matchesQueueSearch(
  query: string,
  fields: Array<string | null | undefined>,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => f?.toLowerCase().includes(q));
}

/**
 * Safety triage priority (SOS FIFO burial fix): an SOS from a live
 * trip, or a high/critical severity report, must surface on the
 * first screen even when 100+ older low reports fill the FIFO page.
 * The queue still fetches/merges/cursors in FIFO order internally;
 * only the actionable display order puts urgent rows first (oldest
 * within each group), so nothing starves and pagination is intact.
 */
export interface SafetyTriageRow extends QueueRow {
  category: string;
  severity: string;
}

export function isUrgentSafetyReport(row: {
  category: string;
  severity: string;
}): boolean {
  return (
    row.category === "sos" ||
    row.severity === "high" ||
    row.severity === "critical"
  );
}

export function sortSafetyTriageRows<T extends SafetyTriageRow>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const urgentDelta =
      Number(isUrgentSafetyReport(b)) - Number(isUrgentSafetyReport(a));
    return urgentDelta !== 0 ? urgentDelta : compareQueueRows(a, b);
  });
}

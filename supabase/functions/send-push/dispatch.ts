// Pure dispatch logic for the send-push Edge Function (issue #944).
//
// Kept free of Deno / web-push / Supabase imports so it is unit-testable
// from Node (tests/push-dispatch.test.mjs) with a mocked push service.
// index.ts wires the real sender and subscription store into this.
//
// Behaviour:
// - Recipients are deduped and capped per request; subscriptions are
//   sent with bounded concurrency (never unbounded Promise.all fan-out).
// - 429 / 5xx / network errors retry up to MAX_ATTEMPTS total attempts
//   with exponential backoff + jitter, respecting Retry-After when the
//   push service sends one (capped, so a hostile/buggy header cannot
//   park the function). 404/410 = dead subscription: prune, no retry.
//   Other 4xx = permanent failure, no retry.
// - TTL/urgency by notification type. Triggers currently send
//   {user_ids,title,body,url,tag}; `type` is accepted as an optional
//   forward-compatible field, and until triggers send it the type is
//   inferred from the tag (trip-*, trip-chat-*, admin-*, ...).
// - Every outcome is counted with a reason; counters carry no
//   endpoints, user ids, or message content.

export const MAX_USER_IDS = 200;
export const MAX_CONCURRENCY = 10;
export const MAX_ATTEMPTS = 3; // 1 initial + 2 retries
export const SEND_TIMEOUT_MS = 10_000;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8_000;
const MAX_RETRY_AFTER_MS = 30_000;

export type PushUrgency = "very-low" | "low" | "normal" | "high";

export interface PushPolicy {
  ttlSeconds: number;
  urgency: PushUrgency;
  category: string;
}

/** Dedupe (order-preserving) and cap the recipient list. */
export function capUserIds(ids: string[]): { ids: string[]; truncated: number } {
  const deduped = [...new Set(ids)];
  return {
    ids: deduped.slice(0, MAX_USER_IDS),
    truncated: Math.max(0, deduped.length - MAX_USER_IDS),
  };
}

/**
 * TTL/urgency by type/tag. Time-critical trip events must not arrive
 * hours late; account/admin notices stay useful for a day and do not
 * need high urgency. Unknown/general keeps the previous 6h TTL.
 */
export function pushPolicy(type: string | undefined, tag: string): PushPolicy {
  const key = `${type ?? ""} ${tag}`.toLowerCase();
  if (/arriv|boarding|meetup|tracking|live/.test(key)) {
    return { ttlSeconds: 15 * 60, urgency: "high", category: "trip-urgent" };
  }
  if (/chat/.test(key)) {
    return { ttlSeconds: 2 * 60 * 60, urgency: "high", category: "chat" };
  }
  if (/trip|cancel/.test(key)) {
    return { ttlSeconds: 2 * 60 * 60, urgency: "high", category: "trip" };
  }
  if (/admin|subscription|driver|account|verif|student/.test(key)) {
    return { ttlSeconds: 24 * 60 * 60, urgency: "normal", category: "account" };
  }
  return { ttlSeconds: 6 * 60 * 60, urgency: "normal", category: "general" };
}

export interface SendError {
  statusCode?: number;
  headers?: Record<string, string | string[] | undefined>;
}

export function isDeadSubscription(err: SendError): boolean {
  return err.statusCode === 404 || err.statusCode === 410;
}

export function isRetryable(err: SendError): boolean {
  if (err.statusCode === undefined) return true; // network/timeout
  return err.statusCode === 429 || err.statusCode >= 500;
}

/** Parse Retry-After (seconds or HTTP date) into capped milliseconds. */
export function retryAfterMs(
  err: SendError,
  nowMs: number = Date.now(),
): number | null {
  const raw = err.headers?.["retry-after"] ?? err.headers?.["Retry-After"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - nowMs;
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.min(ms, MAX_RETRY_AFTER_MS);
}

/** Backoff before retry `attempt` (1 = first retry): 500ms, 1s, … + jitter. */
export function backoffMs(
  attempt: number,
  err: SendError,
  random: () => number = Math.random,
): number {
  const retryAfter = retryAfterMs(err);
  if (retryAfter !== null) return retryAfter;
  const capped = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempt - 1));
  return Math.round(capped * (0.8 + random() * 0.4));
}

export interface DispatchCounters {
  sent: number;
  failed: number;
  pruned: number;
  retried: number;
  /** Failure reason -> count, e.g. "http_500", "http_429", "network". */
  reasons: Record<string, number>;
}

export function emptyCounters(): DispatchCounters {
  return { sent: 0, failed: 0, pruned: 0, retried: 0, reasons: {} };
}

function reasonFor(err: SendError): string {
  return err.statusCode === undefined ? "network" : `http_${err.statusCode}`;
}

export interface DispatchDeps<Sub> {
  send: (sub: Sub) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  maxConcurrency?: number;
  maxAttempts?: number;
}

/**
 * Send to every subscription with bounded concurrency and bounded
 * retry. Returns counters plus the dead subscription ids to prune.
 */
export async function dispatchPush<Sub extends { id: string }>(
  subs: Sub[],
  deps: DispatchDeps<Sub>,
): Promise<{ counters: DispatchCounters; deadIds: string[] }> {
  const counters = emptyCounters();
  const deadIds: string[] = [];
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const maxAttempts = deps.maxAttempts ?? MAX_ATTEMPTS;
  const concurrency = Math.max(
    1,
    Math.min(deps.maxConcurrency ?? MAX_CONCURRENCY, subs.length || 1),
  );

  const sendOne = async (sub: Sub): Promise<void> => {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await deps.send(sub);
        counters.sent += 1;
        return;
      } catch (caught) {
        const err = (caught ?? {}) as SendError;
        if (isDeadSubscription(err)) {
          counters.pruned += 1;
          deadIds.push(sub.id);
          return;
        }
        if (!isRetryable(err) || attempt === maxAttempts) {
          counters.failed += 1;
          const reason = reasonFor(err);
          counters.reasons[reason] = (counters.reasons[reason] ?? 0) + 1;
          return;
        }
        counters.retried += 1;
        await sleep(backoffMs(attempt, err, deps.random));
      }
    }
  };

  // Fixed worker pool: at most `concurrency` sends in flight, ever.
  let next = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (next < subs.length) {
      const sub = subs[next++];
      await sendOne(sub);
    }
  });
  await Promise.all(workers);
  return { counters, deadIds };
}

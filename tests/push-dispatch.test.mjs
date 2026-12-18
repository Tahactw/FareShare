// Regression coverage for send-push dispatch (issue #944).
// Mocked push service only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_CONCURRENCY,
  MAX_USER_IDS,
  backoffMs,
  capUserIds,
  dispatchPush,
  pushPolicy,
  retryAfterMs,
} from "../supabase/functions/send-push/dispatch.ts";

const noSleep = async () => {};
const subs = (n) => Array.from({ length: n }, (_, i) => ({ id: `sub-${i}` }));
const httpError = (statusCode, headers) => ({ statusCode, headers });

test("capUserIds dedupes and caps with a truncation count", () => {
  const ids = ["a", "b", "a", ...Array.from({ length: 300 }, (_, i) => `u${i}`)];
  const { ids: capped, truncated } = capUserIds(ids);
  assert.equal(capped.length, MAX_USER_IDS);
  assert.equal(new Set(capped).size, MAX_USER_IDS);
  assert.equal(truncated, 302 - MAX_USER_IDS);
});

test("pushPolicy: TTL/urgency by type and by tag inference", () => {
  assert.deepEqual(pushPolicy("trip_arrived", ""), {
    ttlSeconds: 900,
    urgency: "high",
    category: "trip-urgent",
  });
  assert.equal(pushPolicy(undefined, "trip-chat-123").category, "chat");
  assert.equal(pushPolicy(undefined, "trip-123").ttlSeconds, 7200);
  assert.equal(pushPolicy("subscription", "subscription").ttlSeconds, 86400);
  assert.equal(pushPolicy(undefined, "admin-pending").urgency, "normal");
  assert.deepEqual(pushPolicy(undefined, "fareshare"), {
    ttlSeconds: 21600,
    urgency: "normal",
    category: "general",
  });
});

test("429 then success: delivered after exactly one retry", async () => {
  let attempts = 0;
  const { counters, deadIds } = await dispatchPush(subs(1), {
    sleep: noSleep,
    send: async () => {
      attempts += 1;
      if (attempts === 1) throw httpError(429);
    },
  });
  assert.equal(attempts, 2);
  assert.deepEqual(counters, {
    sent: 1,
    failed: 0,
    pruned: 0,
    retried: 1,
    reasons: {},
  });
  assert.deepEqual(deadIds, []);
});

test("410: pruned immediately, never retried", async () => {
  let attempts = 0;
  const { counters, deadIds } = await dispatchPush(subs(1), {
    sleep: noSleep,
    send: async () => {
      attempts += 1;
      throw httpError(410);
    },
  });
  assert.equal(attempts, 1);
  assert.equal(counters.pruned, 1);
  assert.equal(counters.retried, 0);
  assert.deepEqual(deadIds, ["sub-0"]);
});

test("permanent 500: fails after the attempt cap with a reason counter", async () => {
  let attempts = 0;
  const { counters } = await dispatchPush(subs(1), {
    sleep: noSleep,
    send: async () => {
      attempts += 1;
      throw httpError(500);
    },
  });
  assert.equal(attempts, 3);
  assert.equal(counters.failed, 1);
  assert.equal(counters.retried, 2);
  assert.deepEqual(counters.reasons, { http_500: 1 });
});

test("network error retries; other 4xx does not", async () => {
  let networkAttempts = 0;
  const network = await dispatchPush(subs(1), {
    sleep: noSleep,
    send: async () => {
      networkAttempts += 1;
      if (networkAttempts < 3) throw new Error("socket timeout");
    },
  });
  assert.equal(network.counters.sent, 1);
  assert.equal(networkAttempts, 3);

  let badAttempts = 0;
  const bad = await dispatchPush(subs(1), {
    sleep: noSleep,
    send: async () => {
      badAttempts += 1;
      throw httpError(400);
    },
  });
  assert.equal(badAttempts, 1);
  assert.deepEqual(bad.counters.reasons, { http_400: 1 });
});

test("Retry-After is respected and capped; backoff doubles with jitter", () => {
  assert.equal(retryAfterMs(httpError(429, { "retry-after": "2" })), 2000);
  assert.equal(retryAfterMs(httpError(429, { "retry-after": "9999" })), 30000);
  assert.equal(retryAfterMs(httpError(500)), null);
  const mid = () => 0.5;
  assert.equal(backoffMs(1, httpError(500), mid), 500);
  assert.equal(backoffMs(2, httpError(500), mid), 1000);
  assert.equal(backoffMs(1, httpError(429, { "retry-after": "3" }), mid), 3000);
});

test("200 subscriptions: concurrency never exceeds the bound", async () => {
  let concurrent = 0;
  let maxConcurrent = 0;
  const started = Date.now();
  const { counters } = await dispatchPush(subs(200), {
    sleep: noSleep,
    send: async () => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, 5));
      concurrent -= 1;
    },
  });
  const elapsed = Date.now() - started;
  assert.equal(counters.sent, 200);
  assert.equal(maxConcurrent, MAX_CONCURRENCY);
  // 200 x 5ms at concurrency 10 ~= 100ms; unbounded would be ~5ms and
  // serial 1000ms. Bounded-parallel must land well under serial.
  assert.ok(elapsed < 500, `elapsed ${elapsed}ms`);
});

test("normal case (3 subscriptions) is not slowed by the pool", async () => {
  const started = Date.now();
  const { counters } = await dispatchPush(subs(3), {
    sleep: noSleep,
    send: async () => {
      await new Promise((r) => setTimeout(r, 5));
    },
  });
  assert.equal(counters.sent, 3);
  assert.ok(Date.now() - started < 100);
});

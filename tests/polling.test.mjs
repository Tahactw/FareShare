// Regression coverage for the shared polling scheduler (issue #939).
// Pure scheduler logic with fake timers: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import { createPoller, nextPollDelay } from "../src/lib/polling.ts";

// Manual clock: timers fire only when advance() moves time past them.
function fakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeoutFn: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
    pending: () => timers.size,
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        let earliest = null;
        for (const [id, t] of timers) {
          if (t.at <= target && (!earliest || t.at < earliest.t.at)) {
            earliest = { id, t };
          }
        }
        if (!earliest) break;
        timers.delete(earliest.id);
        now = earliest.t.at;
        earliest.t.fn();
        // Let the async task + reschedule settle before the next timer.
        await Promise.resolve();
        await Promise.resolve();
      }
      now = target;
      await Promise.resolve();
    },
  };
}

function makePoller(clock, task, extra = {}) {
  return createPoller(task, {
    intervalMs: 2000,
    random: () => 0.5, // jitter factor exactly 1.0
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    isOnline: () => true,
    isVisible: () => true,
    ...extra,
  });
}

test("nextPollDelay: healthy cadence exact, failures double to the cap", () => {
  const mid = () => 0.5;
  assert.equal(nextPollDelay(2000, 0, 60_000, mid), 2000);
  assert.equal(nextPollDelay(2000, 1, 60_000, mid), 4000);
  assert.equal(nextPollDelay(2000, 2, 60_000, mid), 8000);
  assert.equal(nextPollDelay(2000, 3, 60_000, mid), 16_000);
  assert.equal(nextPollDelay(2000, 4, 60_000, mid), 32_000);
  assert.equal(nextPollDelay(2000, 5, 60_000, mid), 60_000, "capped");
  assert.equal(nextPollDelay(2000, 9, 60_000, mid), 60_000, "stays capped");
});

test("nextPollDelay: jitter stays within ±20% of the backoff", () => {
  assert.equal(nextPollDelay(2000, 1, 60_000, () => 0), 3200);
  const hi = nextPollDelay(2000, 1, 60_000, () => 0.999999);
  assert.ok(hi > 4000 && hi <= 4800, `jitter high bound, got ${hi}`);
});

test("healthy poller keeps the base interval", async () => {
  const clock = fakeClock();
  const runs = [];
  const poller = makePoller(clock, async () => {
    runs.push(clock.now());
    return true;
  });
  poller.start();
  await clock.advance(10_000);
  poller.stop();
  assert.deepEqual(runs, [2000, 4000, 6000, 8000, 10_000]);
});

test("repeated failure backs off; success returns to base interval", async () => {
  const clock = fakeClock();
  const runs = [];
  let fail = true;
  const poller = makePoller(clock, async () => {
    runs.push(clock.now());
    return !fail;
  });
  poller.start();
  // t=2000 fail -> +4000; t=6000 fail -> +8000; t=14000 fail -> +16000
  await clock.advance(14_000);
  assert.deepEqual(runs, [2000, 6000, 14_000]);
  fail = false;
  // t=30000 succeeds -> next at base 2000 -> t=32000, 34000
  await clock.advance(20_000);
  poller.stop();
  assert.deepEqual(runs, [2000, 6000, 14_000, 30_000, 32_000, 34_000]);
});

test("a throwing task counts as failure", async () => {
  const clock = fakeClock();
  const runs = [];
  const poller = makePoller(clock, async () => {
    runs.push(clock.now());
    throw new Error("network down");
  });
  poller.start();
  await clock.advance(6000);
  poller.stop();
  assert.deepEqual(runs, [2000, 6000], "second run after 4s backoff, not 2s");
});

test("60s outage in the lobby: <=6 requests instead of ~30", async () => {
  const clock = fakeClock();
  let requests = 0;
  const poller = makePoller(
    clock,
    async () => {
      requests += 1;
      return false; // server/network failing the whole minute
    },
    { immediate: true },
  );
  poller.start();
  await Promise.resolve();
  await Promise.resolve();
  await clock.advance(60_000);
  poller.stop();
  // Runs at 0, 4s, 12s, 28s, 60s with jitter factor 1.0.
  assert.equal(requests, 5);
  assert.ok(requests <= 6);
});

test("offline: zero requests; online resume runs once immediately", async () => {
  const clock = fakeClock();
  let online = true;
  const runs = [];
  const poller = makePoller(
    clock,
    async () => {
      runs.push(clock.now());
      return true;
    },
    { isOnline: () => online },
  );
  poller.start();
  await clock.advance(2000);
  assert.deepEqual(runs, [2000]);

  online = false;
  poller.pause(); // `offline` event
  await clock.advance(60_000);
  assert.deepEqual(runs, [2000], "no requests while offline");

  online = true;
  poller.resume(); // `online` event: immediate, no interval wait
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(runs, [2000, 62_000], "resume within the same tick");
  await clock.advance(2000);
  poller.stop();
  assert.deepEqual(runs, [2000, 62_000, 64_000], "base cadence after resume");
});

test("hidden tab: scheduled tick does not run; visible resume is immediate", async () => {
  const clock = fakeClock();
  let visible = true;
  const runs = [];
  const poller = makePoller(
    clock,
    async () => {
      runs.push(clock.now());
      return true;
    },
    { isVisible: () => visible },
  );
  poller.start();
  visible = false; // hidden before first tick, no pause() call
  await clock.advance(30_000);
  assert.deepEqual(runs, [], "no requests while hidden");
  visible = true;
  poller.resume();
  await Promise.resolve();
  await Promise.resolve();
  poller.stop();
  assert.deepEqual(runs, [30_000]);
});

test("slow request longer than the interval never overlaps", async () => {
  const clock = fakeClock();
  let concurrent = 0;
  let maxConcurrent = 0;
  let release;
  const poller = makePoller(
    clock,
    () =>
      new Promise((resolve) => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        release = () => {
          concurrent -= 1;
          resolve(true);
        };
      }),
    { immediate: true },
  );
  poller.start();
  await clock.advance(10_000); // 5 intervals pass during one slow request
  poller.trigger(); // manual refresh mid-flight: queues, does not overlap
  poller.resume();
  await clock.advance(10_000);
  assert.equal(maxConcurrent, 1);
  release(); // first run finishes -> exactly one queued follow-up
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(concurrent, 1, "queued follow-up started after, not during");
  release();
  await Promise.resolve();
  await Promise.resolve();
  poller.stop();
  assert.equal(maxConcurrent, 1);
});

test("canRun gate skips without counting as failure", async () => {
  const clock = fakeClock();
  let allowed = false;
  const runs = [];
  const poller = makePoller(
    clock,
    async () => {
      runs.push(clock.now());
      return true;
    },
    { canRun: () => allowed },
  );
  poller.start();
  await clock.advance(6000);
  assert.deepEqual(runs, [], "gated ticks do not run");
  allowed = true;
  await clock.advance(2000);
  poller.stop();
  assert.deepEqual(runs, [8000], "retried at base interval, no backoff");
});

test("stop cancels the pending run and ignores in-flight completion", async () => {
  const clock = fakeClock();
  let runs = 0;
  const poller = makePoller(clock, async () => {
    runs += 1;
    return true;
  });
  poller.start();
  poller.stop();
  await clock.advance(10_000);
  assert.equal(runs, 0);
  assert.equal(clock.pending(), 0);
});

test("intervalMs null: no periodic runs, resume still runs once", async () => {
  const clock = fakeClock();
  const runs = [];
  const poller = makePoller(
    clock,
    async () => {
      runs.push(clock.now());
      return true;
    },
    { intervalMs: null },
  );
  poller.start();
  await clock.advance(120_000);
  assert.deepEqual(runs, []);
  poller.resume();
  await Promise.resolve();
  await Promise.resolve();
  await clock.advance(120_000);
  poller.stop();
  assert.deepEqual(runs, [120_000]);
});

test("resume burst during a run does not queue a duplicate", async () => {
  const clock = fakeClock();
  let runs = 0;
  let release;
  const poller = makePoller(
    clock,
    () =>
      new Promise((resolve) => {
        runs += 1;
        release = () => resolve(true);
      }),
    { immediate: true },
  );
  poller.start();
  poller.resume(); // focus
  poller.resume(); // visibilitychange, same return burst
  release();
  await Promise.resolve();
  await Promise.resolve();
  poller.stop();
  assert.equal(runs, 1);
});

test("pause during a run then resume queues one fresh follow-up", async () => {
  const clock = fakeClock();
  let runs = 0;
  let release;
  const poller = makePoller(
    clock,
    () =>
      new Promise((resolve) => {
        runs += 1;
        release = () => resolve(true);
      }),
    { immediate: true },
  );
  poller.start();
  poller.pause(); // tab hidden mid-fetch
  poller.resume(); // tab visible again: pre-hide result may be stale
  release();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(runs, 2);
  release();
  await Promise.resolve();
  poller.stop();
});

test("network pollers use the shared poller, not raw setInterval (#939)", async () => {
  const { readFile } = await import("node:fs/promises");
  const track = await readFile(
    new URL("../src/app/trips/track/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(track, /usePolling\(load, \{ intervalMs: 15_000 \}\)/);
  // The only track interval is the 1s relative-freshness clock (#1253),
  // which touches no network; fetching stays on the shared poller.
  assert.match(track, /setInterval\(\(\) => setNowMs\(Date\.now\(\)\), 1_000\)/);
  assert.doesNotMatch(track, /setInterval\([^)]*\bload\b/);

  const lobby = await readFile(
    new URL("../src/app/trips/[id]/lobby/ClientPage.tsx", import.meta.url),
    "utf8",
  );
  // Waitlist refresh goes through usePolling at its 3s cadence; the
  // only remaining lobby interval is the 500ms offer-countdown clock.
  assert.match(lobby, /intervalMs: 3000,\s+immediate: true/);
  assert.doesNotMatch(lobby, /setInterval\(\(\) => \{\s+if \(document\.visibilityState/);
});

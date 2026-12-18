// Pull-to-refresh + data-freshness primitives (issue #814).
//
// Pure logic only, so the gesture math, the Arabic freshness wording,
// and the anti-stacking gate are unit-testable without a DOM. The
// React wiring lives in src/components/PullToRefresh.tsx.

/** Pull distance (after resistance) that arms a refresh on release. */
export const PULL_THRESHOLD_PX = 72;

/** Hard cap on the visible pull, however far the finger travels. */
export const MAX_PULL_PX = 112;

/**
 * Convert a raw downward finger travel into the visible pull distance.
 * Resistance (half speed) is what makes the gesture feel like pulling
 * against the list instead of dragging it 1:1, and the cap keeps a
 * long drag from pushing the content off screen.
 */
export function pullDistance(rawDeltaY: number): number {
  if (!Number.isFinite(rawDeltaY) || rawDeltaY <= 0) return 0;
  return Math.min(MAX_PULL_PX, rawDeltaY * 0.5);
}

export function pullArmed(distance: number): boolean {
  return distance >= PULL_THRESHOLD_PX;
}

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

// Egyptian Arabic count wording: 1 and 2 get their own word, 3-10
// take the plural, 11+ take the singular accusative («منذ ١٥ ثانية»).
function countLabel(
  count: number,
  one: string,
  two: string,
  few: string,
  many: string,
): string {
  if (count === 1) return one;
  if (count === 2) return two;
  if (count <= 10) return `${numberFormatter.format(count)} ${few}`;
  return `${numberFormatter.format(count)} ${many}`;
}

/**
 * Compact freshness label tied to the last SUCCESSFUL fetch.
 * Returns null when nothing has succeeded yet — the caller must not
 * claim freshness it does not have.
 */
export function freshnessLabel(
  lastSuccessAt: number | null,
  now: number,
): string | null {
  if (lastSuccessAt === null || !Number.isFinite(lastSuccessAt)) return null;
  const elapsedMs = Math.max(0, now - lastSuccessAt);
  const seconds = Math.floor(elapsedMs / 1000);
  if (seconds < 5) return "اتحدّث دلوقتي";
  if (seconds < 60) {
    return `اتحدّث منذ ${countLabel(seconds, "ثانية واحدة", "ثانيتين", "ثواني", "ثانية")}`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `اتحدّث منذ ${countLabel(minutes, "دقيقة واحدة", "دقيقتين", "دقايق", "دقيقة")}`;
  }
  const hours = Math.floor(minutes / 60);
  return `اتحدّث منذ ${countLabel(hours, "ساعة واحدة", "ساعتين", "ساعات", "ساعة")}`;
}

/**
 * Single-flight gate shared by manual pulls, the refresh button, and
 * the silent timers: whoever acquires first owns the fetch, everyone
 * else is turned away instead of stacking a duplicate request.
 * The owner token means a stale finisher can never release a gate a
 * newer fetch has since taken.
 */
export type RefreshGate = {
  tryAcquire: () => symbol | null;
  release: (token: symbol) => void;
  inFlight: () => boolean;
};

export function createRefreshGate(): RefreshGate {
  let owner: symbol | null = null;
  return {
    tryAcquire() {
      if (owner !== null) return null;
      owner = Symbol("refresh");
      return owner;
    },
    release(token: symbol) {
      if (owner === token) owner = null;
    },
    inFlight() {
      return owner !== null;
    },
  };
}

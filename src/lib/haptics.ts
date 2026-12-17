/**
 * Safe haptic feedback for core ride actions (issue #817).
 *
 * `navigator.vibrate` exists on Android browsers but not on iOS Safari or
 * most desktops, and it can throw in sandboxed frames. Every call here is
 * a silent no-op where unsupported and never throws, so callers can fire
 * it on a success path without guarding.
 *
 * Patterns are short and distinct per action. Callers must trigger these
 * only after the action actually succeeded (server-confirmed), never on
 * taps, validation failures, error paths, or polling/refresh events.
 */
export type HapticKind = "tap" | "join" | "publish" | "board" | "settle";

export const HAPTIC_PATTERNS: Record<HapticKind, number | number[]> = {
  // Landing CTA tap — unchanged from the original inline vibrate(12).
  tap: 12,
  // Joined a trip: one firm pulse.
  join: 20,
  // Published a trip: short pulse, then a longer confirmation.
  publish: [15, 50, 30],
  // Boarding PIN accepted: two even pulses.
  board: [30, 40, 30],
  // Cash settled / receipt confirmed: three rising pulses.
  settle: [12, 40, 12, 40, 24],
};

export function haptic(kind: HapticKind): void {
  try {
    if (typeof navigator === "undefined") return;
    if (typeof navigator.vibrate !== "function") return;
    navigator.vibrate(HAPTIC_PATTERNS[kind]);
  } catch {
    // Unsupported or blocked (iframe policy, no user activation, ...):
    // haptics are decoration, never a reason to break the action.
  }
}

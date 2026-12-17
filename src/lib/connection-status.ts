/**
 * Global connection-status bar state machine (issue #941).
 *
 * Pure transitions only — timers and `navigator.onLine` live in the
 * component, so the flap/debounce rules are unit-testable without a DOM.
 *
 * Rules:
 * - First load online: stay hidden, never flash a "back" message.
 * - First load offline: show the offline bar right away (that is the
 *   honest state, not a flash).
 * - A confirmed drop (still offline after the debounce window) shows
 *   the offline bar; a blip shorter than the window never reaches here.
 * - Coming back from a shown offline bar swaps to the short "back"
 *   message, which then expires to hidden.
 * - Dropping again while "back" is showing returns to offline (the
 *   component debounces that drop too, so rapid flapping does not
 *   flicker the text back and forth).
 */
export type ConnectionBarState = "hidden" | "offline" | "back";

export type ConnectionEvent =
  | "initial-online"
  | "initial-offline"
  | "went-offline"
  | "went-online"
  | "back-expired";

/** A drop must last this long before the bar appears (still < 1s). */
export const OFFLINE_DEBOUNCE_MS = 600;

/** How long the «رجع النت» message stays before dismissing itself. */
export const BACK_MESSAGE_MS = 3000;

export function nextConnectionState(
  state: ConnectionBarState,
  event: ConnectionEvent,
): ConnectionBarState {
  switch (event) {
    case "initial-online":
      return "hidden";
    case "initial-offline":
      return "offline";
    case "went-offline":
      return "offline";
    case "went-online":
      // Only announce a return if we actually announced the drop.
      return state === "offline" || state === "back" ? "back" : "hidden";
    case "back-expired":
      return state === "back" ? "hidden" : state;
  }
}

// Issue #812: one honest offline voice for the whole app. The shell
// banner (OfflineBanner) and every key mutating action (join, publish,
// board, settle) read from here so a student on a weak campus network
// always hears "this is the connection", never a generic failure that
// sounds like the app — or their account — is at fault.

export const OFFLINE_BANNER_TEXT =
  "مفيش نت دلوقتي. أول ما الاتصال يرجع، كمّل من مكانك من غير ما تحدّث الصفحة.";

/**
 * True only when the browser itself reports no connection. Server
 * rendering has no navigator, so it reads as online and the banner
 * decides after hydration — no flash of a wrong banner, no hydration
 * mismatch.
 */
export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Offline copy for a mutating action that was not even attempted.
 * `action` is the Egyptian Arabic verb phrase for what the student
 * tried, e.g. offlineActionMessage("نضمّك للرحلة").
 */
export function offlineActionMessage(action: string): string {
  return `مفيش نت دلوقتي، فمش هنقدر ${action}. أول ما النت يرجع، جرّب تاني من مكانك من غير ما تحدّث الصفحة.`;
}

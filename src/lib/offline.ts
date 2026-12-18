// Issue #812: one honest offline voice for key mutating actions
// (join, publish, board, settle) so a student on a weak campus
// network always hears "this is the connection", never a generic
// failure that sounds like the app — or their account — is at fault.
// The persistent shell indicator is ConnectionStatusBar (#941); this
// module only guards actions before they are dispatched offline.

/**
 * True only when the browser itself reports no connection. Server
 * rendering has no navigator, so it reads as online.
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

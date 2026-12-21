// One copy-to-clipboard chain for every surface. navigator.clipboard
// is absent in in-app webviews / non-secure contexts and writeText can
// reject on permission; surfaces that called it bare (family share
// link, subscription receipt) silently did nothing there, while
// onboarding / InstaPay / trip-invite each hand-rolled the same
// legacy fallback. Clipboard API first, then a temporary offscreen
// textarea + execCommand, false on total failure — never throws, so
// callers keep their own honest error/manual step.

// Share-sheet rejections that must stay SILENT at every share
// surface, never fall through to the copy chain: AbortError (the
// user dismissed the sheet — copying instead would put text they
// chose not to share, e.g. the family live-tracking link, on their
// clipboard) and InvalidStateError (a share sheet is already open,
// possibly from another component — copying behind it paints a
// «copied» state under a sheet the user is still interacting with).
// Name-based, not an instanceof check: older webviews reject
// with plain Error objects carrying the same name.
function shareErrorName(error: unknown): unknown {
  return typeof error === "object" && error !== null
    ? (error as { name?: unknown }).name
    : undefined;
}

export function isShareAbortError(error: unknown): boolean {
  return shareErrorName(error) === "AbortError";
}

export function isShareInProgressError(error: unknown): boolean {
  return shareErrorName(error) === "InvalidStateError";
}

type ClipboardEnv = {
  navigator?: { clipboard?: { writeText?: (text: string) => Promise<void> } };
  document?: Document;
};

export async function copyTextToClipboard(
  text: string,
  env: ClipboardEnv = {},
): Promise<boolean> {
  const nav =
    env.navigator ??
    (typeof navigator !== "undefined" ? navigator : undefined);
  const doc =
    env.document ?? (typeof document !== "undefined" ? document : undefined);

  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied / webview block — fall through to legacy.
    }
  }

  if (!doc?.body) return false;
  try {
    const area = doc.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    // Offscreen, not display:none (selection needs a rendered box);
    // fixed + preventScroll so focus cannot jump the page, and the
    // explicit selection range is what iOS Safari requires before
    // execCommand('copy') will copy from a textarea.
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "-9999px";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    doc.body.appendChild(area);
    try {
      area.focus({ preventScroll: true });
      area.select();
      area.setSelectionRange(0, text.length);
      return doc.execCommand("copy");
    } finally {
      area.remove();
    }
  } catch {
    return false;
  }
}

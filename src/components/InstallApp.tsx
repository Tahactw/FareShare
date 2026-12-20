"use client";

// PWA install experience (Taha, 2026-12-11: «وضبطه بأجمد طريقة حاجة
// محترفة»). Design spec by Gemini (local API), audited against the app:
// doodle accents on the dark tokens, Egyptian copy, no store badges or
// dishonest claims — installing just puts the FareShare icon on the home
// screen and opens the same app full-screen.
//
// One module store captures `beforeinstallprompt` as early as the layout
// mounts (Chrome fires it once; missing it means no native prompt), and
// every surface (landing card, home card, القائمة menu entry) reads the
// same state. iOS Safari has no install event, so it gets an instruction
// sheet instead. Installed (standalone) hides everything, everywhere.

import { useEffect, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, ChevronLeft, Download, MoreVertical, Plus, Share, X } from "lucide-react";
import Logo from "@/components/Logo";
import { useDialogA11y } from "@/lib/useDialogA11y";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type InstallState = {
  /** Chrome/Android gave us a native prompt we can fire. */
  canPrompt: boolean;
  /** iPhone/iPad Safari: manual Share → Add to Home Screen flow. */
  isIOS: boolean;
  /** iPad Safari: use iPad-specific sheet copy and toolbar directions. */
  isIPad: boolean;
  /** Desktop browser: use desktop-specific landing-card copy. */
  isDesktop: boolean;
  /** Already running as the installed app (or appinstalled just fired). */
  installed: boolean;
  /** Brief thank-you state right after a successful install. */
  justInstalled: boolean;
  sheetOpen: boolean;
  /**
   * Browsers without beforeinstallprompt that can still install via
   * their own menu (Firefox Android, Samsung Internet, desktop
   * Firefox/Safari...). They get manual-steps sheet instead of hiding.
   */
  manualKind: "firefox-android" | "android" | "desktop" | null;
  /** Card dismissed this session (native prompt or X): hide immediately. */
  cardDismissed: boolean;
};

const DISMISS_KEY = "fs_install_dismissed_at";
const DISMISS_COUNT_KEY = "fs_install_dismiss_count";
const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000; // 14 days, never nag
const MAX_DISMISSALS = 2; // after that the card never auto-shows again

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let pendingInstalled = false;
let state: InstallState = {
  canPrompt: false,
  isIOS: false,
  isIPad: false,
  isDesktop: false,
  installed: false,
  justInstalled: false,
  sheetOpen: false,
  manualKind: null,
  cardDismissed: false,
};
const listeners = new Set<() => void>();

function setState(patch: Partial<InstallState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function detectIOS() {
  const ua = navigator.userAgent;
  const iosDevice =
    /iPhone|iPad|iPod/.test(ua) ||
    // iPadOS 13+ reports as Macintosh but has touch points.
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  // Only Safari can Add to Home Screen on iOS; Chrome/Firefox on iOS
  // cannot, so the sheet would send them nowhere. CriOS/FxiOS/EdgiOS
  // are the giveaway tokens.
  // In-app webviews can carry Safari too, but cannot Add to Home Screen.
  const inAppWebview =
    /FBAN|FBAV|Instagram|WhatsApp|Telegram|BytedanceWebview|musical_ly|Snapchat|MicroMessenger|Line\/|GSA\//.test(
      ua,
    );
  const safari =
    /Safari/.test(ua) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) &&
    !inAppWebview;
  return iosDevice && safari;
}

function detectStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function detectManualKind(
  ua: string,
  isIOS: boolean,
): InstallState["manualKind"] {
  if (isIOS) return null; // Safari sheet handles iOS; other iOS browsers cannot install.
  // Any iOS device (Chrome/Firefox/webview: isIOS false) cannot use the
  // desktop manual flow either — never fall through to "desktop".
  if (/iPhone|iPad|iPod/.test(ua)) return null;
  // In-app webviews cannot install; manual steps would send them nowhere.
  if (
    /FBAN|FBAV|Instagram|WhatsApp|Telegram|BytedanceWebview|musical_ly|Snapchat|MicroMessenger|Line\/|GSA\//.test(
      ua,
    )
  )
    return null;
  if (/Android/.test(ua)) {
    return /Firefox|FxiOS/.test(ua) ? "firefox-android" : "android";
  }
  // Desktop: Chrome/Edge usually fire beforeinstallprompt; Firefox and
  // Safari do not, but their menus can still install / add to dock.
  return "desktop";
}

let listenersArmed = false;

// Chrome's one-shot events can precede hydration. Buffer them immediately
// and only update observable state after armListeners has run.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    if (listenersArmed) setState({ canPrompt: true });
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    pendingInstalled = true;
    if (listenersArmed) {
      setState({ canPrompt: false, installed: true, justInstalled: true });
      window.setTimeout(() => setState({ justInstalled: false }), 3400);
    }
  });
}

function armListeners() {
  if (listenersArmed || typeof window === "undefined") return;
  listenersArmed = true;

  const ua = navigator.userAgent;
  const isIOS = detectIOS();
  // iPad needs its own sheet copy; iPadOS 13+ may report as Macintosh.
  const iPadDevice =
    /iPad/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  // Desktop landing copy is for UAs without any mobile device token.
  const isDesktop = !/Android|iPhone|iPad|iPod|Mobile/.test(ua);

  // Sync buffered events only after hydration to keep snapshots stable.
  setState({
    canPrompt: deferredPrompt !== null,
    isIOS,
    isIPad: isIOS && iPadDevice,
    isDesktop,
    installed: detectStandalone(),
    manualKind: detectManualKind(ua, isIOS),
  });

  if (pendingInstalled) {
    // A pre-hydration install gets the same 3.4-second thank-you state.
    setState({ installed: true, justInstalled: true });
    window.setTimeout(() => setState({ justInstalled: false }), 3400);
  }

  window
    .matchMedia("(display-mode: standalone)")
    .addEventListener("change", (e) => {
      if (e.matches) setState({ installed: true });
    });

  // Installability on Chrome requires a service worker with a fetch
  // handler. Ours is network-first for navigations and never serves a
  // stale app shell (see public/sw.js).
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // A failed registration only costs the native prompt; the site
      // itself is unaffected.
    });
  }
}

export function useInstall() {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  useEffect(armListeners, []);
  return snapshot;
}

/** Fire the native prompt (Android/Chrome) or open the iOS sheet. */
export async function requestInstall() {
  if (deferredPrompt) {
    const promptEvent = deferredPrompt;
    deferredPrompt = null;
    setState({ canPrompt: false });
    // User-driven like the Notification permission prompt: deliberately
    // no timeout. But prompt()/userChoice can reject (event already
    // consumed, prompt unavailable) and every caller fires this with
    // `void`, so an escaping rejection is unhandled and the dismissal
    // cooldown below never records. Treat a failed native prompt like
    // a dismissal: don't nag.
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      // Native-prompt dismissals share the card's cooldown and dismissal cap.
      if (outcome === "dismissed") rememberDismissal();
    } catch {
      rememberDismissal();
    }
    // appinstalled (if accepted) flips the thank-you state; a dismissal
    // just leaves the card — Chrome will not re-fire the event this
    // session, and the menu entry hides until it does.
    return;
  }
  if (state.isIOS || state.manualKind) setState({ sheetOpen: true });
}

function cardSuppressed() {
  try {
    const count = Number(localStorage.getItem(DISMISS_COUNT_KEY) ?? 0);
    if (Number.isFinite(count) && count >= MAX_DISMISSALS) return true;
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    // A future/corrupt timestamp (clock set ahead at dismissal, then
    // corrected) makes the age negative, which is < COOLDOWN_MS — the
    // card would stay suppressed until that future date + 14 days.
    // Mirror push.ts: only a real past dismissal inside the window counts.
    const age = Date.now() - at;
    return Number.isFinite(at) && age >= 0 && age < COOLDOWN_MS;
  } catch {
    return false;
  }
}

function rememberDismissal() {
  setState({ cardDismissed: true });
  try {
    const parsed = Number(localStorage.getItem(DISMISS_COUNT_KEY) ?? 0);
    // A corrupt count parses to NaN and NaN + 1 stays NaN forever, so
    // the MAX_DISMISSALS cap would never trigger. Restart from zero.
    const count =
      Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
    localStorage.setItem(DISMISS_COUNT_KEY, String(count + 1));
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // Private mode: the card simply returns next visit.
  }
}

/**
 * Mounted once in the root layout: arms the install listeners + service
 * worker, renders the iOS instruction sheet and the post-install
 * thank-you toast. Renders nothing otherwise.
 */
export function InstallManager() {
  const { sheetOpen, isIOS, isIPad, isDesktop, manualKind, justInstalled } =
    useInstall();
  const sheetTitle = isIOS
    ? isIPad
      ? "ثبّت فير شير على الآيباد"
      : "ثبّت فير شير على الآيفون"
    : manualKind === "desktop"
      ? "ثبّت فير شير على جهازك"
      : "ثبّت فير شير على موبايلك";
  const sheetSub = isIOS
    ? "خطوتين بس من متصفح سفاري، وهيبقى على شاشتك الرئيسية."
    : manualKind === "desktop"
      ? "خطوتين من قائمة المتصفح، وهيبقى عندك زي أي تطبيق."
      : "خطوتين من قائمة المتصفح، وهيبقى على شاشتك الرئيسية.";
  const reduceMotion = useReducedMotion();
  const dialogRef = useDialogA11y<HTMLDivElement>(sheetOpen, () =>
    setState({ sheetOpen: false }),
  );

  return (
    <>
      <AnimatePresence>
        {justInstalled ? (
          <motion.div
            key="install-thanks"
            role="status"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { type: "spring", stiffness: 380, damping: 30 }
            }
            className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[80] mx-auto flex w-[calc(100%-2rem)] max-w-[398px] items-center gap-3 rounded-3xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-4 shadow-2xl shadow-[color:var(--fs-scrim)]"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
              <Check className="h-6 w-6" strokeWidth={2.6} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-black text-[var(--fs-text)]">
                تمام! التطبيق اتثبّت <span aria-hidden="true">🎉</span>
              </span>
              <span className="block text-[13px] font-bold leading-5 text-[var(--fs-text-muted)]">
                {isDesktop
                  ? "هتلاقي أيقونة فير شير على سطح المكتب أو في شريط التطبيقات، افتحه منها على طول."
                  : "هتلاقي أيقونة فير شير على شاشتك الرئيسية، افتحه منها على طول."}
              </span>
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {sheetOpen ? (
          <div
            ref={dialogRef}
            data-dialog-root
            className="fixed inset-0 z-[80]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="fs-install-sheet-title"
          >
            <motion.button
              type="button"
              tabIndex={-1}
              aria-label="اقفل"
              className="absolute inset-0 h-full w-full cursor-default bg-[var(--fs-scrim)]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setState({ sheetOpen: false })}
            />
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 360, damping: 34 }
              }
              className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[430px] rounded-t-[28px] border-t border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3"
            >
              <div
                className="mx-auto mb-4 h-1 w-10 rounded-full bg-[var(--fs-border)]"
                aria-hidden="true"
              />
              <div className="flex items-start gap-3">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-bg)]">
                  <Logo className="h-12 w-12" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2
                    id="fs-install-sheet-title"
                    className="text-lg font-black leading-6 text-[var(--fs-text)]"
                  >
                    {sheetTitle}
                  </h2>
                  <p className="mt-0.5 text-[13px] font-bold text-[var(--fs-text-muted)]">
                    {sheetSub}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="اقفل"
                  onClick={() => setState({ sheetOpen: false })}
                  className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface)] text-[var(--fs-text)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-5 space-y-3">
                <div className="flex items-center gap-3.5 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface)] p-3.5">
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--fs-brand)] text-sm font-black text-[var(--fs-brand-text)]"
                  >
                    ١
                  </span>
                  <p className="flex-1 text-[15px] font-bold leading-6 text-[var(--fs-text)]">
                    {isIOS ? (
                      <>
                        دوس على زرار{" "}
                        <span className="text-[var(--fs-brand-text)]">المشاركة</span>{" "}
                        {isIPad ? "في شريط سفاري فوق" : "في شريط سفاري تحت"}
                      </>
                    ) : (
                      manualKind === "desktop" ? (
                        <>
                          افتح <span className="text-[var(--fs-brand-text)]">قائمة المتصفح</span>{" "}
                          من شريط الأدوات فوق
                        </>
                      ) : (
                        <>
                          دوس على{" "}
                          <span className="text-[var(--fs-brand-text)]">قائمة المتصفح ⋮</span>
                        </>
                      )
                    )}
                  </p>
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-brand-text)]">
                    {isIOS ? (
                      <Share className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <MoreVertical className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-3.5 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface)] p-3.5">
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--fs-brand)] text-sm font-black text-[var(--fs-brand-text)]"
                  >
                    ٢
                  </span>
                  <p className="flex-1 text-[15px] font-bold leading-6 text-[var(--fs-text)]">
                    {isIOS ? (
                      <>
                        انزل تحت واختار{" "}
                        <span className="text-[var(--fs-brand-text)]">
                          «إضافة إلى الشاشة الرئيسية»
                        </span>
                      </>
                    ) : manualKind === "desktop" ? (
                      <>
                        اختار{" "}
                        <span className="text-[var(--fs-brand-text)]">
                          «تثبيت التطبيق» أو «إضافة إلى سطح المكتب»
                        </span>
                      </>
                    ) : (
                      <>
                        اختار{" "}
                        <span className="text-[var(--fs-brand-text)]">
                          «تثبيت» أو «إضافة إلى الشاشة الرئيسية»
                        </span>
                      </>
                    )}
                  </p>
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-text)]">
                    <span className="flex h-6 w-6 items-center justify-center rounded-[7px] border-2 border-current">
                      <Plus className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
                    </span>
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setState({ sheetOpen: false })}
                className="tap mt-5 w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-3.5 text-base font-black text-[var(--fs-on-brand)] shadow-lg shadow-[color:color-mix(in_srgb,var(--fs-brand)_25%,transparent)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99]"
              >
                تمام، فهمت
              </button>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>
    </>
  );
}

/**
 * The install card for the guest landing and the signed-in home hub.
 * Shows whenever installation is actually possible: native prompt
 * captured, iOS Safari sheet, or manual menu steps on browsers without
 * beforeinstallprompt (Firefox Android etc). Never when already
 * installed; respects the dismissal cooldown.
 */
export function InstallCard({
  variant,
}: {
  variant: "landing" | "home";
}) {
  void variant;
  const { canPrompt, isIOS, isDesktop, installed, manualKind, cardDismissed } = useInstall();
  const reduceMotion = useReducedMotion();
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    setDismissed(cardSuppressed());
  }, []);

  if (installed || cardDismissed || dismissed === null || dismissed) return null;
  if (!canPrompt && !isIOS && !manualKind) return null;

  // Only the landing variant changes copy on desktop; home stays unchanged.
  // Gemini Hydrogen round 1: short copy that fits two full lines at
  // 360-390px with no truncation ellipsis. (The landing no longer
  // renders this card for guests at all.)
  const title = isDesktop ? "ثبّت فير شير على جهازك" : "ثبّت فير شير على موبايلك";
  const benefit = isDesktop
    ? "افتحه بضغطة واحدة من سطح المكتب"
    : "افتحه بلمسة واحدة من الشاشة الرئيسية";

  return (
    <motion.section
      aria-label="تثبيت التطبيق"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 320, damping: 30, delay: 0.35 }
      }
      className="fs-a-card relative overflow-hidden px-3.5 py-3"
    >
      <div className="relative flex items-center gap-3">
        <span className="fs-a-install-icon" aria-hidden="true">FS</span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold leading-5 text-[var(--fs-text)]">
            {title}
          </p>
          <p className="text-[12px] leading-4 text-[var(--fs-text-muted)]">
            {benefit}
          </p>
        </div>
        <motion.button
          type="button"
          whileTap={reduceMotion ? undefined : { scale: 0.97 }}
          transition={{ type: "spring", stiffness: 500, damping: 28 }}
          onClick={() => void requestInstall()}
          className="tap relative flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-3)] px-3.5 text-[13.5px] font-semibold text-[var(--fs-text)] transition"
        >
          <Download className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          تثبيت
        </motion.button>
        <button
          type="button"
          aria-label="مش دلوقتي"
          onClick={() => {
            rememberDismissal();
            setDismissed(true);
          }}
          className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--fs-text-muted)] transition hover:bg-[var(--fs-surface-alt)] hover:text-[var(--fs-text)]"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </motion.section>
  );
}

/**
 * «ثبّت التطبيق» row for the القائمة sheet. Always available while not
 * installed (even after the card was dismissed) — the permanent,
 * non-nagging way in.
 */
export function InstallMenuItem({ onNavigate }: { onNavigate?: () => void }) {
  const { canPrompt, isIOS, isDesktop, installed, manualKind } = useInstall();
  if (installed || (!canPrompt && !isIOS && !manualKind)) return null;

  return (
    <button
      type="button"
      onClick={() => {
        onNavigate?.();
        void requestInstall();
      }}
      className="tap flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-start transition hover:bg-[var(--fs-surface-alt)]"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
        <Download className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold text-[var(--fs-text)]">
          {isDesktop ? "ثبّت التطبيق على جهازك" : "ثبّت التطبيق على موبايلك"}
        </span>
        <span className="block text-xs font-bold text-[var(--fs-text-muted)]">
          {isDesktop
            ? "وصول سريع من سطح المكتب"
            : "وصول سريع من الشاشة الرئيسية"}
        </span>
      </span>
      <ChevronLeft
        className="h-4 w-4 shrink-0 text-[var(--fs-text-muted)]"
        aria-hidden="true"
      />
    </button>
  );
}

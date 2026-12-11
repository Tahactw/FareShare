"use client";

// Web Push opt-in UX (Taha, 2026-12-11). Design spec by Gemini (local
// API), audited: doodle bell on the dark tokens, Egyptian copy, soft
// prompt only — permission is NEVER requested on load, only from the
// student's own tap. Card on home (every signed-in state incl.
// pending-activation), permanent toggle row in القائمة, honest denied
// help sheet, iOS install-first guidance (push needs the installed
// PWA on iOS 16.4+).

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Bell, BellOff, BellRing, ChevronLeft, X } from "lucide-react";
import { requestInstall } from "@/components/InstallApp";
import {
  currentPushState,
  disablePush,
  enablePush,
  type PushState,
} from "@/lib/push";

const DISMISS_KEY = "fs_push_dismissed_at";
const DISMISS_COUNT_KEY = "fs_push_dismiss_count";
const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_DISMISSALS = 2;

function cardSuppressed() {
  try {
    const count = Number(localStorage.getItem(DISMISS_COUNT_KEY) ?? 0);
    if (count >= MAX_DISMISSALS) return true;
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    return at > 0 && Date.now() - at < COOLDOWN_MS;
  } catch {
    return false;
  }
}

function rememberDismissal() {
  try {
    const count = Number(localStorage.getItem(DISMISS_COUNT_KEY) ?? 0);
    localStorage.setItem(DISMISS_COUNT_KEY, String(count + 1));
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // Private mode: card simply returns next visit.
  }
}

let sheetOpener: ((kind: "denied" | "ios") => void) | null = null;

/** Mounted once in the root layout: renders the help sheets. */
export function PushManager() {
  const [sheet, setSheet] = useState<"denied" | "ios" | null>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    sheetOpener = setSheet;
    return () => {
      sheetOpener = null;
    };
  }, []);

  const steps =
    sheet === "ios"
      ? [
          "ثبّت فير شير على شاشتك الرئيسية الأول (زرار التثبيت تحت).",
          "افتح التطبيق من الأيقونة، مش من المتصفح.",
          "فعّل الإشعارات من القائمة — هتوصلك تنبيهات الجروب على طول.",
        ]
      : [
          "دوس على علامة القفل أو الإعدادات جنب عنوان الموقع فوق.",
          "ادخل على «الأذونات» أو «الإشعارات».",
          "اختار «سماح» وبعدها اعمل تحديث للصفحة.",
        ];

  return (
    <AnimatePresence>
      {sheet ? (
        <div
          className="fixed inset-0 z-[80]"
          role="dialog"
          aria-modal="true"
          aria-label={
            sheet === "ios" ? "الإشعارات على الآيفون" : "الإشعارات مقفولة"
          }
        >
          <motion.button
            type="button"
            aria-label="اقفل"
            className="absolute inset-0 h-full w-full cursor-default bg-black/60"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSheet(null)}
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
            className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[430px] rounded-t-[28px] border-t border-[#2F3F44] bg-[#1A2326] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3"
          >
            <div
              className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#2F3F44]"
              aria-hidden="true"
            />
            <div className="flex items-start gap-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[#2F3F44] bg-[#12181A] text-[#FFB03A]">
                <BellOff className="h-7 w-7" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-lg font-black leading-6 text-[#F2F6F7]">
                  {sheet === "ios"
                    ? "الإشعارات على الآيفون"
                    : "الإشعارات مقفولة من المتصفح"}
                </p>
                <p className="mt-0.5 text-[13px] font-bold text-[#9BAEB3]">
                  {sheet === "ios"
                    ? "آبل بتسمح بالإشعارات بس من التطبيق المثبّت."
                    : "عشان ترجع تشغّلها في ثواني، اعمل الخطوات دي:"}
                </p>
              </div>
              <button
                type="button"
                aria-label="اقفل"
                onClick={() => setSheet(null)}
                className="tap flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#232F33] text-[#F2F6F7]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              {steps.map((step, i) => (
                <div
                  key={step}
                  className="flex items-center gap-3.5 rounded-2xl border border-[#2F3F44] bg-[#232F33] p-3.5"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[#FF9605] text-sm font-black text-[#FFB03A]">
                    {["١", "٢", "٣"][i]}
                  </span>
                  <p className="flex-1 text-[15px] font-bold leading-6 text-[#F2F6F7]">
                    {step}
                  </p>
                </div>
              ))}
            </div>

            {sheet === "ios" ? (
              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  void requestInstall();
                }}
                className="tap mt-5 w-full rounded-2xl bg-[#FF9605] px-5 py-3.5 text-base font-black text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00] active:scale-[0.99]"
              >
                ثبّت التطبيق الأول
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSheet(null)}
                className="tap mt-5 w-full rounded-2xl bg-[#FF9605] px-5 py-3.5 text-base font-black text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00] active:scale-[0.99]"
              >
                تمام، فهمت
              </button>
            )}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

function usePushState() {
  const [state, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void currentPushState().then((s) => {
      if (alive) setState(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const toggle = useCallback(async () => {
    if (busy) return;
    if (state === "denied") {
      sheetOpener?.("denied");
      return;
    }
    if (state === "ios-needs-install") {
      sheetOpener?.("ios");
      return;
    }
    setBusy(true);
    try {
      setState(
        state === "subscribed" ? await disablePush() : await enablePush(),
      );
    } catch {
      setState(await currentPushState());
    } finally {
      setBusy(false);
    }
  }, [busy, state]);

  return { state, busy, toggle };
}

/** Contextual soft-prompt card for the signed-in home (all states). */
export function PushCard() {
  const { state, busy, toggle } = usePushState();
  const reduceMotion = useReducedMotion();
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    setDismissed(cardSuppressed());
  }, []);

  if (dismissed === null || dismissed) return null;
  if (
    state === "loading" ||
    state === "subscribed" ||
    state === "unsupported" ||
    state === "denied"
  )
    return null;

  const ios = state === "ios-needs-install";

  return (
    <motion.section
      aria-label="تفعيل الإشعارات"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 320, damping: 30, delay: 0.2 }
      }
      className="relative overflow-hidden rounded-[24px] border border-[#2F3F44] bg-[#1A2326] p-4"
    >
      <div className="relative flex items-start gap-3">
        <span className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[#2F3F44] bg-[#12181A] text-[#FFB03A]">
          <BellRing className="h-7 w-7" strokeWidth={2.2} aria-hidden="true" />
          <svg
            className="pointer-events-none absolute -left-1 -top-1 h-4 w-4 text-[#FF9605]"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2 14C4 8 8 4 14 2M2 9c2-3 5-5 8-6"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeDasharray="1 4"
            />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[17px] font-black leading-6 text-[#F2F6F7]">
            ماتضيعش مكانك في المشوار!
          </p>
          <svg
            className="mt-0.5 h-[6px] w-24 text-[#FF9605]"
            viewBox="0 0 96 6"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2 4c10-3 18 2 28-1s18 2 28-1 18 2 36 0"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </svg>
          <p className="mt-1 text-[13px] font-bold leading-5 text-[#9BAEB3]">
            {ios
              ? "ثبّت التطبيق الأول، وبعدها هنبعتلك تنبيه أول ما حد ينضم لجروبك."
              : "هنبعتلك تنبيه أول ما حد ينضم لجروبك، أو توصلك رسالة، أو حسابك يتفعّل."}
          </p>
        </div>
        <button
          type="button"
          aria-label="مش دلوقتي"
          onClick={() => {
            rememberDismissal();
            setDismissed(true);
          }}
          className="tap flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#9BAEB3] transition hover:bg-[#232F33] hover:text-[#F2F6F7]"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <motion.button
        type="button"
        disabled={busy}
        whileTap={reduceMotion ? undefined : { scale: 0.97 }}
        transition={{ type: "spring", stiffness: 500, damping: 28 }}
        onClick={() => void toggle()}
        className="tap relative mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#FF9605] px-5 py-3.5 text-base font-black text-[#171717] shadow-lg shadow-[#FF9605]/25 transition hover:bg-[#F08C00] disabled:opacity-60"
      >
        <Bell className="h-5 w-5" strokeWidth={2.6} aria-hidden="true" />
        {busy ? "ثانية واحدة…" : ios ? "إزاي أفعّلها؟" : "فعّل الإشعارات"}
      </motion.button>
    </motion.section>
  );
}

/** Permanent toggle row for the القائمة sheet. */
export function PushMenuItem() {
  const { state, busy, toggle } = usePushState();
  if (state === "loading" || state === "unsupported") return null;

  const on = state === "subscribed";
  const sub =
    state === "subscribed"
      ? "الإشعارات شغالة وهتوصلك أول بأول"
      : state === "denied"
        ? "مقفولة من إعدادات المتصفح"
        : state === "ios-needs-install"
          ? "ضيف التطبيق للشاشة الرئيسية الأول"
          : "فعّلها عشان تتابع جروبك لحظة بلحظة";

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void toggle()}
      className="tap flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-start transition hover:bg-[var(--fs-surface-alt)] disabled:opacity-60"
      aria-pressed={on}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[rgba(255,150,5,0.16)] text-[#FFB03A]">
        {on ? (
          <BellRing className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        ) : (
          <Bell className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold text-[#F2F6F7]">
          إشعارات الجروب
        </span>
        <span className="block text-xs font-bold text-[#9BAEB3]">{sub}</span>
      </span>
      {state === "denied" || state === "ios-needs-install" ? (
        <span className="flex shrink-0 items-center gap-1 rounded-full border border-[#FFB03A] px-2.5 py-1 text-xs font-black text-[#FFB03A]">
          {state === "denied" ? "إزاي أفتحها؟" : "طريقة التثبيت"}
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={`relative h-7 w-12 shrink-0 rounded-full border-2 transition-colors ${
            on
              ? "border-[#FF9605] bg-[#FF9605]"
              : "border-[#2F3F44] bg-[#232F33]"
          }`}
        >
          <span
            className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full transition-all ${
              on ? "left-[3px] bg-[#171717]" : "right-[3px] bg-[#9BAEB3]"
            }`}
          />
        </span>
      )}
    </button>
  );
}

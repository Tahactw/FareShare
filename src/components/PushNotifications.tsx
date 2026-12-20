"use client";

// Web Push opt-in UX (Taha, 2026-12-11). Design spec by Gemini (local
// API), audited: doodle bell on the dark tokens, Egyptian copy, soft
// prompt only — permission is NEVER requested on load, only from the
// student's own tap. Small bell pill in the notifications sheet
// header (NotificationsBell.tsx, Taha 2026-12-11 10:19 — big home
// card removed), permanent toggle row in القائمة, honest denied
// help sheet, iOS install-first guidance (push needs the installed
// PWA on iOS 16.4+).

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Bell, BellOff, BellRing, ChevronLeft, X } from "lucide-react";
import { requestInstall } from "@/components/InstallApp";
import { loadPush } from "@/lib/backend-lazy";
import { useDialogA11y } from "@/lib/useDialogA11y";
import { useUserRole } from "@/lib/useUserRole";
import type { PushState } from "@/lib/push";

let sheetOpener: ((kind: "denied" | "ios") => void) | null = null;

export function openPushSheet(kind: "denied" | "ios") {
  sheetOpener?.(kind);
}

/** Mounted once in the root layout: renders the help sheets. */
export function PushManager() {
  const [sheet, setSheet] = useState<"denied" | "ios" | null>(null);
  const reduceMotion = useReducedMotion();
  const dialogRef = useDialogA11y<HTMLDivElement>(sheet !== null, () =>
    setSheet(null),
  );

  useEffect(() => {
    sheetOpener = setSheet;
    return () => {
      sheetOpener = null;
    };
  }, []);

  const steps =
    sheet === "ios"
      ? [
          "افتح فير شير في سفاري الأول — التثبيت على الآيفون والآيباد بيتم من سفاري بس، مش من متصفح تاني أو من جوه تطبيق تاني.",
          "من سفاري ثبّت فير شير على شاشتك الرئيسية: دوس «مشاركة» واختار «إضافة إلى الشاشة الرئيسية» (زرار التثبيت تحت بيوريك الخطوات وانت في سفاري).",
          "افتح التطبيق من الأيقونة، مش من المتصفح، وسجّل دخولك وفعّل الإشعارات من القائمة أو جرس الإشعارات — وبعدها ممكن توصلك تحديثات رحلاتك وحسابك على الجهاز ده حتى والتطبيق مقفول، حسب إعدادات الجهاز والشبكة.",
        ]
      : [
          "لو فاتح من المتصفح: دوس علامة القفل أو الإعدادات جنب عنوان الموقع فوق. ولو فاتح من التطبيق المثبّت: افتح إعدادات الجهاز وادخل على إشعارات فير شير.",
          "ادخل على «الأذونات» أو «الإشعارات» واختار «سماح» لو الخيار متاح.",
          "اعمل تحديث للصفحة أو اقفل التطبيق وافتحه تاني، وسجّل دخولك لو مطلوب، وبعدها فعّل الإشعارات من القائمة أو جرس الإشعارات.",
        ];

  return (
    <AnimatePresence>
      {sheet ? (
        <div
          ref={dialogRef}
          data-dialog-root
          className="fixed inset-0 z-[80]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="push-sheet-heading"
        >
          <motion.button
            type="button"
            tabIndex={-1}
            aria-label="اقفل"
            className="absolute inset-0 h-full w-full cursor-default bg-[var(--fs-scrim)]"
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
            className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[430px] rounded-t-[28px] border-t border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3"
          >
            <div
              className="mx-auto mb-4 h-1 w-10 rounded-full bg-[var(--fs-border)]"
              aria-hidden="true"
            />
            <div className="flex items-start gap-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-brand-text)]">
                <BellOff className="h-7 w-7" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h2
                  id="push-sheet-heading"
                  className="text-lg font-black leading-6 text-[var(--fs-text)]"
                >
                  {sheet === "ios"
                    ? "الإشعارات على الآيفون والآيباد"
                    : "الإشعارات مقفولة من الإعدادات"}
                </h2>
                <p className="mt-0.5 text-[13px] font-bold text-[var(--fs-text-muted)]">
                  {sheet === "ios"
                    ? "آبل بتسمح بالإشعارات بس من التطبيق المثبّت على iOS 16.4 أو أحدث؛ لو جهازك أقدم من كده هتلاقي إشعاراتك في جرس الإشعارات."
                    : "مقفولة من إعدادات المتصفح أو الجهاز. اعمل الخطوات دي، وبعدها فعّلها من القائمة أو جرس الإشعارات:"}
                </p>
              </div>
              <button
                type="button"
                aria-label="اقفل"
                onClick={() => setSheet(null)}
                className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface)] text-[var(--fs-text)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <ol className="mt-5 space-y-3">
              {steps.map((step, i) => (
                <li
                  key={step}
                  className="flex items-center gap-3.5 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface)] p-3.5"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--fs-brand)] text-sm font-black text-[var(--fs-brand-text)]"
                  >
                    {["١", "٢", "٣"][i]}
                  </span>
                  <p className="flex-1 text-[15px] font-bold leading-6 text-[var(--fs-text)]">
                    {step}
                  </p>
                </li>
              ))}
            </ol>

            {sheet === "ios" ? (
              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  void requestInstall();
                }}
                className="tap mt-5 w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-3.5 text-base font-black text-[var(--fs-on-brand)] shadow-lg shadow-[color:color-mix(in_srgb,var(--fs-brand)_25%,transparent)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99]"
              >
                ثبّت التطبيق الأول
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSheet(null)}
                className="tap mt-5 w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-3.5 text-base font-black text-[var(--fs-on-brand)] shadow-lg shadow-[color:color-mix(in_srgb,var(--fs-brand)_25%,transparent)] transition hover:bg-[var(--fs-brand-hover)] active:scale-[0.99]"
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

// Keep identical to PUSH_STATE_EVENT in push.ts; the string stays
// local to preserve the dynamic-import code splitting. Bell rebind
// results publish here so every mounted toggle stays honest.
const PUSH_STATE_EVENT = "fareshare:push-state";

// Module-level toggle lock: every usePushState instance (bell pill,
// menu item) has its own busy state, so same-tick double-taps and
// pill-then-menu taps ran enable/disable concurrently, with the
// direction decided by a possibly stale state. Symbol token so a
// stale holder's finally cannot release a newer holder's lock.
let pushToggleLock: symbol | null = null;

export function usePushState() {
  const [state, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;

    const onPublishedState = (event: Event) => {
      if (!alive) return;
      const next = (event as CustomEvent<PushState>).detail;
      if (next) setState(next);
    };

    window.addEventListener(PUSH_STATE_EVENT, onPublishedState);

    void loadPush()
      .then(({ currentPushState }) => currentPushState())
      .then((s) => {
        if (alive) setState(s);
      })
      .catch(() => {
        if (alive) setState("unsupported");
      });

    return () => {
      alive = false;
      window.removeEventListener(PUSH_STATE_EVENT, onPublishedState);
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

    if (pushToggleLock) return;
    const token = Symbol("pushToggle");
    pushToggleLock = token;
    try {
      setBusy(true);
      const { currentPushState, disablePush, enablePush } = await loadPush();
      try {
        // rebind-failed deliberately goes through enablePush: permission and
        // the browser endpoint normally already exist, so this retries only
        // the account claim and does not unsubscribe/resubscribe.
        setState(
          state === "subscribed" ? await disablePush() : await enablePush(),
        );
      } catch {
        setState(await currentPushState());
      }
    } catch {
      // Push chunk unavailable: leave the toggle state as-is.
    } finally {
      if (pushToggleLock === token) pushToggleLock = null;
      setBusy(false);
    }
  }, [busy, state]);

  return { state, busy, toggle };
}

/** Permanent toggle row for the القائمة sheet. Guests never see it: push
 * subscriptions are claimed to a live account (push.ts "no-user"), so a
 * guest toggle could only request permission + create an unclaimable
 * browser subscription, or loop on "rebind-failed" with a stale token. */
export function PushMenuItem() {
  const { state, busy, toggle } = usePushState();
  const { role } = useUserRole();
  if (role === "guest" || role === "loading") return null;
  if (state === "loading" || state === "unsupported") return null;

  const on = state === "subscribed";
  const sub = busy
    ? "ثانية… بنحدّث حالة الإشعارات على الجهاز ده"
    : state === "subscribed"
      ? "الإشعارات شغالة على الجهاز ده — دوس لإيقافها هنا بس"
      : state === "rebind-failed"
        ? "الإشعارات مش مربوطة بالحساب ده على الجهاز ده — دوس للمحاولة تاني"
        : state === "denied"
          ? "مقفولة من إعدادات المتصفح أو الجهاز — دوس للمساعدة"
          : state === "ios-needs-install"
            ? "ضيف التطبيق للشاشة الرئيسية من سفاري الأول (iOS 16.4 أو أحدث)"
            : "فعّلها على الجهاز ده عشان ممكن توصلك تحديثات رحلاتك وحسابك حتى والتطبيق مقفول، حسب إعدادات الجهاز والشبكة";

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void toggle()}
      className="tap flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-start transition hover:bg-[var(--fs-surface-alt)] disabled:opacity-60"
      aria-pressed={
        state === "subscribed" ||
        state === "default" ||
        state === "unsubscribed"
          ? on
          : undefined
      }
      aria-busy={busy || undefined}
      aria-haspopup={
        state === "denied" || state === "ios-needs-install"
          ? "dialog"
          : undefined
      }
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
        {on ? (
          <BellRing className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        ) : (
          <Bell className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        )}
      </span>

      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold text-[var(--fs-text)]">
          الإشعارات الفورية
        </span>
        <span
          aria-live="polite"
          className={`block text-xs font-bold ${
            state === "rebind-failed"
              ? "text-[var(--fs-brand-text)]"
              : "text-[var(--fs-text-muted)]"
          }`}
        >
          {sub}
        </span>
      </span>

      {state === "rebind-failed" ? (
        <span className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--fs-brand-text)] px-2.5 py-1 text-xs font-black text-[var(--fs-brand-text)]">
          حاول تاني
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      ) : state === "denied" || state === "ios-needs-install" ? (
        <span className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--fs-brand-text)] px-2.5 py-1 text-xs font-black text-[var(--fs-brand-text)]">
          {state === "denied" ? "إزاي أفتحها؟" : "طريقة التثبيت"}
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={`relative h-7 w-12 shrink-0 rounded-full border-2 transition-colors ${
            on
              ? "border-[var(--fs-brand)] bg-[var(--fs-brand)]"
              : "border-[var(--fs-border)] bg-[var(--fs-surface-alt)]"
          }`}
        >
          <span
            className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full transition-all ${
              on
                ? "left-[3px] bg-[var(--fs-on-brand)]"
                : "right-[3px] bg-[var(--fs-text-muted)]"
            }`}
          />
        </span>
      )}
    </button>
  );
}

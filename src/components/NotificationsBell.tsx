"use client";

// Header bell + notifications inbox (Taha, 2026-12-11 10:19 EET:
// «خليه جمب طلبة هيليوبليس فوق لما تدوسها تفتح وتكون قائمة بكل
// الاشعارات وفيه زي جرس عشان يفعل الاشعارت بس صغير»). Replaces the
// big home PushCard. Design spec by Gemini (local API), audited:
// small doodle bell next to the «طلبة هليوبوليس» chip, orange unread
// badge, bottom sheet (mobile) / dropdown panel (desktop) listing
// public.notifications newest first, small push-enable bell pill in
// the sheet header. Signed-in only (pending-activation included);
// guests see no bell.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  Crown,
  LogOut,
  MessageCircle,
  PartyPopper,
  ShieldCheck,
  UserPlus,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { loadBackend, loadPush } from "@/lib/backend-lazy";
import { useUserRole } from "@/lib/useUserRole";
import { usePushState } from "@/components/PushNotifications";
import { useDialogA11y } from "@/lib/useDialogA11y";
import EmptyState from "@/components/EmptyState";
import { usePolling } from "@/lib/usePolling";
import { safeInternalPath } from "@/lib/safe-redirect";
import { stripInvisibleControlsMultiline } from "@/lib/invisible-controls";

type InboxRow = {
  id: string;
  type: string;
  title: string;
  body: string;
  url: string;
  is_read: boolean;
  created_at: string;
};

const TYPE_ICON: Record<string, { Icon: typeof Bell; color: string }> = {
  join: { Icon: UserPlus, color: "var(--fs-brand-text)" },
  full: { Icon: PartyPopper, color: "var(--fs-brand-text)" },
  chat: { Icon: MessageCircle, color: "var(--fs-text)" },
  activated: { Icon: ShieldCheck, color: "var(--fs-success)" },
  rejected: { Icon: BellOff, color: "var(--fs-danger)" },
  admin_transfer: { Icon: Crown, color: "var(--fs-brand-text)" },
  left: { Icon: LogOut, color: "var(--fs-text-muted)" },
  trip_cancelled: { Icon: XCircle, color: "var(--fs-danger)" },
  new_student: { Icon: UserPlus, color: "var(--fs-brand-text)" },
  driver: { Icon: ShieldCheck, color: "var(--fs-brand-text)" },
  subscription: { Icon: Wallet, color: "var(--fs-brand-text)" },
};

/**
 * Validate an inbox row at the load boundary (Dash assignment, PR #318
 * review): the query result was cast straight to InboxRow[], so a
 * malformed row reached React as title/body, relativeTime() as an
 * unparseable created_at ("Invalid Date" label), and router.push() as
 * an unchecked url. Malformed rows are ignored, never clearing the
 * valid rows around them; url must be empty (openRow falls back to
 * /home/) or pass safeInternalPath — the same guard as the auth
 * redirect, because a bare startsWith("/") check admits "/\evil.com"
 * (WHATWG parsing treats the backslash as a slash and resolves
 * off-origin) and "/..//evil.com" (dot-segment normalization yields
 * a protocol-relative pathname).
 */
function isInboxRow(row: unknown): row is InboxRow {
  if (!row || typeof row !== "object") return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    r.id.length > 0 &&
    typeof r.type === "string" &&
    typeof r.title === "string" &&
    typeof r.body === "string" &&
    typeof r.url === "string" &&
    (r.url === "" || safeInternalPath(r.url) !== null) &&
    typeof r.is_read === "boolean" &&
    typeof r.created_at === "string" &&
    Number.isFinite(Date.parse(r.created_at))
  );
}

/** Arabic-Indic digits, matching the sheet footer (٥٠/٣٠/٩٠) and ar-EG dates. */
function arNum(n: number): string {
  return n.toLocaleString("ar-EG", { useGrouping: false });
}

// Notification dates are Cairo campus dates like the rest of the app:
// pin the zone (and the same-year check) instead of trusting the
// device timezone, which can shift the shown day/year at boundaries.
function cairoYear(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    timeZone: "Africa/Cairo",
  }).format(date);
}

function cairoDateLabel(date: Date): string {
  return date.toLocaleDateString("ar-EG", {
    day: "numeric",
    month: "long",
    year: cairoYear(date) === cairoYear(new Date()) ? undefined : "numeric",
    timeZone: "Africa/Cairo",
  });
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  // A future-dated row (clock skew) is not "now": show its date instead
  // of claiming it just arrived.
  if (diff < -60000) {
    return `بتاريخ ${cairoDateLabel(new Date(iso))}`;
  }
  const min = Math.floor(diff / 60000);
  if (min < 1) return "دلوقتي";
  if (min < 60)
    return min === 1
      ? "من دقيقة"
      : min === 2
        ? "من دقيقتين"
        : min <= 10
          ? `من ${arNum(min)} دقايق`
          : `من ${arNum(min)} دقيقة`;
  const hours = Math.floor(min / 60);
  if (hours < 24)
    return hours === 1
      ? "من ساعة"
      : hours === 2
        ? "من ساعتين"
        : hours <= 10
          ? `من ${arNum(hours)} ساعات`
          : `من ${arNum(hours)} ساعة`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "امبارح";
  if (days < 7) return days === 2 ? "من يومين" : `من ${arNum(days)} أيام`;
  return cairoDateLabel(new Date(iso));
}

/** Arabic count label for unread notifications (1/2/3-10/11+ forms). */
function unreadLabel(unread: number): string {
  if (unread === 1) return "إشعار جديد";
  if (unread === 2) return "إشعارين جداد";
  if (unread <= 10) return `${arNum(unread)} إشعارات جديدة`;
  return `${arNum(unread)} إشعار جديد`;
}

/**
 * Pure decision for the inbox reset effect (unit-checked): reset when
 * signed out, or when the live profile id differs from the user the
 * loaded inbox belongs to — a direct account switch (e.g. sign-in as
 * another account in a second tab) keeps signedIn true, so [signedIn]
 * alone never fires. A transient profile-null must not wipe the inbox,
 * and the initial profile load (loadedUserId still null) must not reset.
 * rows non-null implies loadedUserId non-null (load() sets the ref before
 * setting rows), so the null-guard cannot miss a leak.
 */
function inboxResetNeeded(
  signedIn: boolean,
  profileUserId: string | null,
  loadedUserId: string | null,
): boolean {
  if (!signedIn) return true;
  return (
    profileUserId !== null &&
    loadedUserId !== null &&
    profileUserId !== loadedUserId
  );
}

/**
 * Push-enable row for the sheet (Taha 2026-12-21 05:50 EET «ضبط دول»,
 * Gemini Flash Lite ruling after Hydrogen daily-cap 429): a full-width
 * row under the sheet header, NOT a pill inside the header row — the
 * long label overflowed the sheet and was clipped horizontally. The
 * visible text is short; the full explanation stays as aria-label.
 */
function PushTogglePill() {
  const { state, busy, toggle } = usePushState();
  if (state === "loading" || state === "unsupported") return null;

  const on = state === "subscribed";
  const label = busy
    ? "ثانية… بنحدّث التنبيهات"
    : on
      ? "التنبيهات شغالة على الجهاز ده — دوس لإيقافها هنا بس"
      : state === "denied"
        ? "التنبيهات مقفولة من الإعدادات — دوس للمساعدة"
        : state === "ios-needs-install"
          ? "ثبّت التطبيق الأول"
          : state === "rebind-failed"
            ? "التنبيهات مش مربوطة بالحساب ده — دوس للمحاولة تاني"
            : "فعّل التنبيهات على الجهاز ده";
  const visibleLabel = busy
    ? "بنحدّث التنبيهات…"
    : on
      ? "التنبيهات شغالة — دوس للإيقاف"
      : state === "denied"
        ? "التنبيهات مقفولة من الإعدادات"
        : state === "ios-needs-install"
          ? "ثبّت التطبيق لتفعيل التنبيهات"
          : state === "rebind-failed"
            ? "التنبيهات مش مربوطة بالحساب ده — دوس للمحاولة"
            : "فعّل التنبيهات على الجهاز ده";
  const Icon = on ? BellRing : state === "denied" ? BellOff : Bell;

  return (
    <button
      type="button"
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={() => void toggle()}
      aria-pressed={
        state === "subscribed" ||
        state === "unsubscribed" ||
        state === "default"
          ? on
          : undefined
      }
      aria-label={label}
      aria-haspopup={
        state === "denied" || state === "ios-needs-install"
          ? "dialog"
          : undefined
      }
      className={`tap mt-3 flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-2xl px-3 py-2 text-center text-[13px] font-black transition disabled:opacity-60 ${
        on
          ? "border border-[var(--fs-brand)] bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]"
          : "border border-dashed border-[var(--fs-border)] bg-[var(--fs-surface)] text-[var(--fs-text)]"
      }`}
    >
      <Icon
        className="h-4 w-4 shrink-0"
        strokeWidth={2.4}
        aria-hidden="true"
      />
      <span className="min-w-0 break-words">{visibleLabel}</span>
    </button>
  );
}

export default function NotificationsBell() {
  const { role, sessionHint, profile } = useUserRole();
  const profileUserId = profile?.user_id ?? null;
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const dialogRef = useDialogA11y<HTMLDivElement>(open, () => setOpen(false));
  const [rows, setRows] = useState<InboxRow[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [markAllFailed, setMarkAllFailed] = useState(false);
  const [markAllBusy, setMarkAllBusy] = useState(false);
  const userIdRef = useRef<string | null>(null);
  const rowsRef = useRef<InboxRow[] | null>(null);
  const reboundForUserRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  // Bumped whenever the inbox identity resets, so an async handler
  // started by the previous account can tell it is stale after an
  // await and must not write state (or navigate) for the new account.
  const identityEpochRef = useRef(0);
  // Synchronous cross-action lock: markAllRead/openRow have no busy
  // state, so a same-tick double-tap re-entered both handlers (twin
  // mark-all updates whose error rollback could resurrect unread after
  // the other succeeded; double row tap decrementing unread twice and
  // pushing twice; two rows racing navigation). Symbol token so a
  // stale holder's finally cannot release a newer holder's lock.
  const actionLockRef = useRef<{ token: symbol; kind: "markAll" | "openRow" } | null>(null);

  const signedIn = role !== "guest" && role !== "loading";

  const load = useCallback(async (): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    const failInitialLoad = () => {
      // Flag refresh failures too, not just the first load: with rows
      // already shown, a silent failure presents a stale list as current.
      setLoadFailed(true);
    };
    try {
      const { getDb, getSessionUser } = await loadBackend();
      const db = getDb();
      if (!db) {
        failInitialLoad();
        return false;
      }
      const user = await getSessionUser();
      if (seq !== loadSeqRef.current) return true;
      if (!user) {
        failInitialLoad();
        return false;
      }
      if (userIdRef.current && userIdRef.current !== user.id) {
        // Account switch: never show the previous account's inbox.
        rowsRef.current = null;
        setRows(null);
        setUnread(0);
        setMarkAllFailed(false);
      }
      userIdRef.current = user.id;
      const [rowsResult, countResult] = await Promise.all([
        db
          .from("notifications")
          .select("id,type,title,body,url,is_read,created_at")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(50),
        // Exact unread total: counting only the 50 newest loaded rows
        // undercounts the panel/aria label when unread rows sit
        // outside that slice.
        db
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .eq("is_read", false),
      ]);
      const { data, error } = rowsResult;
      if (seq !== loadSeqRef.current || userIdRef.current !== user.id) return true;
      if (error || !data) {
        failInitialLoad();
        return false;
      }
      // Display-strip title/body at the load boundary: rows written
      // before the notify_push sink strip (20261221030000) can embed
      // bidi overrides from member free text; never render them raw.
      const list = (data as unknown[]).filter(isInboxRow).map((row) => ({
        ...row,
        title: stripInvisibleControlsMultiline(row.title),
        body: stripInvisibleControlsMultiline(row.body),
      }));
      rowsRef.current = list;
      setRows(list);
      // A failed count falls back to the loaded slice — never fail
      // the inbox over the badge number.
      setUnread(
        countResult.error || countResult.count === null
          ? list.filter((r) => !r.is_read).length
          : countResult.count,
      );
      setLoadFailed(false);
      return true;
    } catch {
      if (seq === loadSeqRef.current) failInitialLoad();
      return false;
    }
  }, []);

  // Rebind this browser's existing push endpoint promptly after sign-in or
  // an account switch. Only a confirmed claim marks the user rebound;
  // a failed claim retries with backoff (and on reconnect) instead of
  // silently leaving pushes bound to the previous account. Resetting
  // on sign-out lets the same account reclaim after release.
  useEffect(() => {
    if (!signedIn) {
      reboundForUserRef.current = null;
      return;
    }

    let cancelled = false;
    let running = false;
    let retryTimer: number | undefined;
    let retryIndex = 0;
    const retryDelays = [1500, 5000, 15000];

    function clearRetry() {
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
        retryTimer = undefined;
      }
    }

    function scheduleRetry() {
      if (cancelled || retryTimer !== undefined) return;

      const wait = retryDelays[retryIndex];
      if (wait === undefined) return;

      retryIndex += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        void rebind();
      }, wait);
    }

    async function rebind() {
      if (cancelled || running) return;
      running = true;
      let shouldRetry = false;

      try {
        const { getSessionUser } = await loadBackend();
        const user = await getSessionUser();

        if (cancelled) return;
        if (!user) {
          shouldRetry = true;
          return;
        }
        if (reboundForUserRef.current === user.id) return;

        const { currentPushState } = await loadPush();
        const state = await currentPushState();
        if (cancelled) return;

        if (state === "subscribed") {
          // Only a successful claim marks an actual endpoint as rebound.
          reboundForUserRef.current = user.id;
          retryIndex = 0;
          clearRetry();
        } else if (
          state === "unsubscribed" ||
          state === "default" ||
          state === "denied" ||
          state === "ios-needs-install"
        ) {
          // There is no usable browser endpoint to rebind. Remember that the
          // check completed so this effect does not poll needlessly.
          reboundForUserRef.current = user.id;
          retryIndex = 0;
          clearRetry();
        } else {
          // rebind-failed/loading/unsupported: never mark this user as rebound.
          // currentPushState has already published rebind-failed to the menu.
          shouldRetry = true;
        }
      } catch {
        shouldRetry = true;
      } finally {
        running = false;
        if (shouldRetry) scheduleRetry();
      }
    }

    function retryWhenOnline() {
      if (cancelled) return;
      clearRetry();
      retryIndex = 0;
      void rebind();
    }

    window.addEventListener("online", retryWhenOnline);
    void rebind();

    return () => {
      cancelled = true;
      clearRetry();
      window.removeEventListener("online", retryWhenOnline);
    };
  }, [signedIn, profileUserId]);

  // Returning null while signed out does not reset state: without this,
  // the next account's sessionHint render exposes the previous inbox.
  // A direct account switch keeps signedIn true while profileUserId flips,
  // so the reset must also fire on the active user id — otherwise the
  // previous account's rows and unread badge stay visible until the next
  // load().
  useEffect(() => {
    if (!inboxResetNeeded(signedIn, profileUserId, userIdRef.current))
      return;
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    // The previous account's in-flight handler must not block the new
    // account's taps; its token-checked finally becomes a no-op.
    actionLockRef.current = null;
    rowsRef.current = null;
    userIdRef.current = null;
    setRows(null);
    setUnread(0);
    setOpen(false);
    setLoadFailed(false);
    setMarkAllFailed(false);
  }, [signedIn, profileUserId]);

  // Badge freshness: on mount, on focus/visibility, and a slow poll
  // while the tab is visible. No realtime channel needed for this.
  // Shared poller (#939): 60s healthy cadence, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume online.
  usePolling(load, {
    intervalMs: 60000,
    enabled: signedIn,
    immediate: true,
    refreshOnFocus: true,
  });

  if (!signedIn && !sessionHint) return null;
  if (role === "guest" && !sessionHint) return null;

  const markAllRead = async () => {
    if (actionLockRef.current) return;
    const token = Symbol("markAll");
    actionLockRef.current = { token, kind: "markAll" };
    setMarkAllBusy(true);
    try {
      const epoch = identityEpochRef.current;
      const uid = userIdRef.current;
      const stale = () =>
        epoch !== identityEpochRef.current || uid !== userIdRef.current;
      const { getDb } = await loadBackend();
      if (stale()) return;
      const db = getDb();
      if (unread === 0) return;
      if (!db || !uid) {
        setMarkAllFailed(true);
        return;
      }
      const prevRows = rowsRef.current;
      const prevUnread = unread;
      // Invalidate any in-flight load() so pre-update data cannot land
      // after the optimistic write and resurrect unread state.
      loadSeqRef.current += 1;
      const nextRows =
        prevRows?.map((r) => ({ ...r, is_read: true })) ?? prevRows;
      rowsRef.current = nextRows;
      setRows(nextRows);
      setUnread(0);
      // .select("id") is the proof: PostgREST returns error=null
      // when RLS/session-expiry matches 0 rows, so a null error
      // alone would fake success while every row stayed unread.
      const { data, error } = await db
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", uid)
        .eq("is_read", false)
        .select("id");
      const failed = Boolean(error) || !data || data.length === 0;
      // A cross-tab account switch during the update cleared the inbox;
      // rolling back here would graft the previous account's rows/unread
      // onto the new account's bell.
      if (failed && !stale()) {
        rowsRef.current = prevRows;
        setRows(prevRows);
        setUnread(prevUnread);
        // Rollback without a word read as the tap doing nothing.
        setMarkAllFailed(true);
        // Zero rows can also mean another tab already read
        // everything — resync so server truth (and the banner,
        // hidden once unread is 0) has the last word.
        void load();
      } else if (!failed && !stale()) {
        setMarkAllFailed(false);
      }
    } finally {
      setMarkAllBusy(false);
      if (actionLockRef.current?.token === token)
        actionLockRef.current = null;
    }
  };

  const openRow = async (row: InboxRow) => {
    if (actionLockRef.current) {
      // A mark-all in flight is already marking this row read, so the
      // tap only needs its navigation; a second openRow is a double-tap
      // or a competing destination and is swallowed.
      if (actionLockRef.current.kind === "markAll") {
        setOpen(false);
        router.push(row.url || "/home/");
      }
      return;
    }
    const token = Symbol("openRow");
    actionLockRef.current = { token, kind: "openRow" };
    try {
      const epoch = identityEpochRef.current;
      const uid = userIdRef.current;
      const { getDb } = await loadBackend().catch(() => ({
        getDb: () => null,
      }));
      // Identity changed while loading: this row belongs to the previous
      // account — do not touch the new account's unread or navigate it
      // to the previous account's destination.
      if (epoch !== identityEpochRef.current || uid !== userIdRef.current)
        return;
      const db = getDb();
      if (!row.is_read) {
        loadSeqRef.current += 1;
        const prevRows = rowsRef.current;
        const prevUnread = unread;
        const nextRows =
          prevRows?.map((r) =>
            r.id === row.id ? { ...r, is_read: true } : r,
          ) ?? prevRows;
        rowsRef.current = nextRows;
        setRows(nextRows);
        setUnread((n) => Math.max(0, n - 1));
        // A failed mark-read must not leave the badge cleared while
        // the server row is still unread. Roll the optimistic write
        // back, then resync: load() alone cannot fix the no-backend
        // branch (it returns without touching rows/unread) and its
        // own failure would leave the badge cleared until the poll.
        // The rowsRef identity guard keeps the rollback from
        // double-counting when a newer load/mark-all has already
        // superseded this optimistic state with server truth.
        const rollbackAndResync = () => {
          if (
            epoch !== identityEpochRef.current ||
            uid !== userIdRef.current ||
            rowsRef.current !== nextRows
          )
            return;
          rowsRef.current = prevRows;
          setRows(prevRows);
          setUnread(prevUnread);
          void load();
        };
        if (db) {
          // Owner-scoped + .select("id") proof: error=null also
          // covers the 0-row RLS/session-expiry match. No
          // is_read=false filter, so already-read-elsewhere still
          // returns the row — empty data only means blocked.
          void db
            .from("notifications")
            .update({ is_read: true })
            .eq("id", row.id)
            .eq("user_id", uid)
            .select("id")
            .then(({ data, error }) => {
              if (error || !data || data.length === 0)
                rollbackAndResync();
            }, rollbackAndResync);
        } else {
          // No backend handle (or loadBackend failed): the optimistic
          // decrement was never persisted, so roll it back.
          rollbackAndResync();
        }
      }
      setOpen(false);
      router.push(row.url || "/home/");
    } finally {
      if (actionLockRef.current?.token === token)
        actionLockRef.current = null;
    }
  };

  return (
    <>
      <motion.button
        type="button"
        whileTap={reduceMotion ? undefined : { scale: 0.92 }}
        transition={{ type: "spring", stiffness: 500, damping: 28 }}
        onClick={() => {
          setOpen(true);
          void load();
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? "notifications-dialog" : undefined}
        aria-label={
          unread > 0 ? `الإشعارات، ${unreadLabel(unread)}` : "الإشعارات"
        }
        className="tap relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] text-[var(--fs-text)] transition hover:border-[var(--fs-brand)] hover:text-[var(--fs-brand-text)]"
      >
        <Bell className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-1 start-[-4px] flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-[var(--fs-surface)] bg-[var(--fs-brand)] px-1 text-[10px] font-black leading-none text-[var(--fs-on-brand)]"
          >
            {unread > 9 ? "٩+" : arNum(unread)}
          </span>
        ) : null}
      </motion.button>

      {/* Portal to body (Taha 2026-12-21 «ضبط دول»): the bell lives in
          the header (z-40 stacking context), so the fixed dialog's
          z-[80] still painted UNDER the bottom nav (z-50) and the nav
          covered the sheet's last lines. As a body-level modal it now
          covers the nav like a real bottom-sheet modal (Gemini). */}
      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
        {open ? (
          <div
            ref={dialogRef}
            id="notifications-dialog"
            data-dialog-root
            className="fixed inset-0 z-[80]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notifications-heading"
          >
            <motion.button
              type="button"
              tabIndex={-1}
              aria-label="اقفل الإشعارات"
              className="absolute inset-0 h-full w-full cursor-default bg-[var(--fs-scrim)]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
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
              className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[calc(80svh-env(safe-area-inset-bottom))] w-full max-w-[430px] flex-col rounded-t-[28px] border-t border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 md:inset-x-auto md:bottom-auto md:end-6 md:top-[76px] md:max-h-[70svh] md:rounded-[24px] md:border"
            >
              <div
                className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-[var(--fs-border)] md:hidden"
                aria-hidden="true"
              />
              <div className="flex shrink-0 items-center gap-2">
                <h2
                  id="notifications-heading"
                  className="flex items-center gap-2 text-lg font-bold text-[var(--fs-text)]"
                >
                  الإشعارات
                  {unread > 0 ? (
                    <span className="fs-c-pill fs-c-pill-amber">
                      {unreadLabel(unread)}
                    </span>
                  ) : null}
                </h2>
                <span className="flex-1" />
                <button
                  type="button"
                  aria-label="اقفل"
                  onClick={() => setOpen(false)}
                  className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface)] text-[var(--fs-text)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <PushTogglePill />

              {unread > 0 ? (
                <button
                  type="button"
                  disabled={markAllBusy}
                  aria-busy={markAllBusy || undefined}
                  aria-label="علّم كل إشعاراتك كمقروء، حتى اللي مش ظاهرة هنا"
                  onClick={() => void markAllRead()}
                  className="tap mt-2 flex min-h-[44px] shrink-0 items-center gap-1.5 self-start text-[13px] font-bold text-[var(--fs-brand-text)] transition hover:text-[var(--fs-brand-text)] disabled:opacity-60"
                >
                  <CheckCheck className="h-4 w-4" aria-hidden="true" />
                  {markAllBusy ? "بنعلّم الكل كمقروء…" : "علّم الكل كمقروء"}
                </button>
              ) : null}
              {markAllFailed && unread > 0 ? (
                <p
                  role="alert"
                  className="mt-1 shrink-0 text-[13px] font-bold text-[var(--fs-danger)]"
                >
                  مقدرناش نعلّم الكل كمقروء — جرّب تاني.
                </p>
              ) : null}

              {rows !== null && loadFailed ? (
                <p
                  role="alert"
                  className="mt-1 shrink-0 text-[13px] font-bold text-[var(--fs-brand-text)]"
                >
                  مقدرناش نحدّث الإشعارات دلوقتي — اللي ظاهر ممكن يكون
                  قديم.{" "}
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="tap font-black underline underline-offset-2"
                  >
                    جرّب التحديث تاني
                  </button>
                </p>
              ) : null}

              <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {rows === null && loadFailed ? (
                  <div className="flex flex-col items-center px-6 py-10 text-center">
                    <p className="text-base font-bold text-[var(--fs-text)]">
                      مقدرناش نحمّل الإشعارات
                    </p>
                    <p className="mt-1 text-[13px] leading-5 text-[var(--fs-text-muted)]">
                      ممكن تكون مشكلة اتصال أو جلسة دخول منتهية أو عطل
                      مؤقت — جرّب تاني، ولو استمرت جرّب تسجّل دخول من
                      جديد.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setLoadFailed(false);
                        void load();
                      }}
                      className="tap mt-4 flex min-h-[44px] items-center rounded-full bg-[var(--fs-brand)] px-4 py-2 text-[13px] font-bold text-[var(--fs-on-brand)] transition active:scale-[0.98]"
                    >
                      إعادة المحاولة
                    </button>
                  </div>
                ) : rows === null ? (
                  <p
                    role="status"
                    aria-live="polite"
                    className="py-10 text-center text-sm font-bold text-[var(--fs-text-muted)]"
                  >
                    بنحمّل إشعاراتك…
                  </p>
                ) : rows.length === 0 ? (
                  <EmptyState
                    compact
                    icon={Bell}
                    title={
                      unread > 0
                        ? "في إشعارات جديدة مش ظاهرة هنا"
                        : "مفيش إشعارات دلوقتي"
                    }
                    description={
                      <>
                        {unread > 0
                          ? `العداد بيقول إن عندك ${unreadLabel(unread)}، بس مقدرناش نعرضها هنا دلوقتي — حدّث القائمة، ولو استمرت سجّل دخول من جديد. `
                          : ""}
                        لما حد ينضم لرحلتك أو يسيبها، أو رحلة تتملي مقاعدها
                        أو تتلغي، أو توصلك رسالة، أو يحصل تغيير في إدارة
                        رحلتك، أو يتحدّث توثيقك أو اشتراكك، هيظهر الإشعار
                        هنا عادةً. ولو إنت أدمن، طلبات توثيق الطلاب
                        والسائقين واشتراكات السائقين اللي مستنية مراجعة
                        هتظهر هنا كمان.
                      </>
                    }
                    primaryAction={
                      unread > 0
                        ? {
                            label: "حدّث الإشعارات",
                            onClick: () => {
                              setLoadFailed(false);
                              void load();
                            },
                          }
                        : {
                            label: "دوّر على رحلة تنضم لها",
                            href: "/home",
                            onClick: () => setOpen(false),
                          }
                    }
                  />
                ) : (
                  <ul className="divide-y divide-[var(--fs-border)]">
                    {rows.map((row) => {
                      const meta = TYPE_ICON[row.type] ?? {
                        Icon: Bell,
                        color: "var(--fs-brand-text)",
                      };
                      return (
                        <li key={row.id}>
                          <button
                            type="button"
                            aria-label={`${row.is_read ? "" : "إشعار غير مقروء: "}${row.title} — ${row.body} (${relativeTime(row.created_at)}) — دوس للفتح${row.is_read ? "" : " وهيتعلّم كمقروء"}`}
                            onClick={() => void openRow(row)}
                            className={`tap relative flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-start transition hover:bg-[var(--fs-surface-alt)] ${
                              row.is_read ? "" : "bg-[var(--fs-c-unread-bg)]"
                            }`}
                          >
                            <span
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--fs-border)] bg-[var(--fs-bg)]"
                              style={{ color: meta.color }}
                            >
                              <meta.Icon
                                className="h-5 w-5"
                                strokeWidth={2.2}
                                aria-hidden="true"
                              />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span
                                className={`block text-sm leading-5 ${
                                  row.is_read
                                    ? "font-semibold text-[var(--fs-text-muted)]"
                                    : "font-bold text-[var(--fs-text)]"
                                }`}
                              >
                                {row.title}
                              </span>
                              <span className="mt-0.5 block text-[13px] leading-5 text-[var(--fs-text-muted)]">
                                {row.body}
                              </span>
                              <time
                                dateTime={row.created_at}
                                className="mt-1 block text-[11px] text-[var(--fs-text-muted)] opacity-85"
                              >
                                {relativeTime(row.created_at)}
                              </time>
                            </span>
                            {!row.is_read ? (
                              <span
                                aria-hidden="true"
                                className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[var(--fs-brand)]"
                              />
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {/* Explanatory footer INSIDE the scroll area (Taha
                    2026-12-21 «ضبط دول», Gemini ruling): as a fixed
                    shrink-0 block it pushed the sheet under the
                    bottom nav and its last lines were hidden. */}
                <p className="mt-3 pb-[env(safe-area-inset-bottom)] text-center text-[11px] leading-5 text-[var(--fs-text-muted)]">
                  {rows !== null && rows.length >= 50
                    ? "بنعرض أحدث ٥٠ إشعار، وممكن يكون في إشعارات أقدم مش ظاهرة هنا. "
                    : ""}
                  التنبيهات الفورية اختيارية؛ زرار التنبيهات فوق أو من
                  القائمة بيوريك حالتها على الجهاز ده وتقدر تفعّلها أو
                  توقفها من هناك، ولو مش ظاهر ممكن لسه بيتحمّل أو جهازك
                  أو متصفحك مش بيدعمها. ومن غيرها هتلاقي إشعاراتك هنا
                  لما تفتح الموقع. إشعارات الانضمام والمغادرة والاكتمال
                  لنفس الرحلة ممكن تتجمّع في إشعار واحد بيتحدّث، ورسايل
                  نفس الرحلة بتتجمّع في إشعار واحد غير مقروء. الإشعارات
                  القديمة ممكن تتمسح تلقائيًا مع وصول إشعارات جديدة:
                  المقروءة بعد ٣٠ يوم، وكلها بعد ٩٠ يوم.
                </p>
              </div>
            </motion.div>
          </div>
        ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </>
  );
}

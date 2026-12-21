"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getDb, getSessionUser, isBackendConfigured } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import { AdminQueueOps } from "@/components/AdminQueueOps";
import {
  cursorFilter,
  matchesQueueSearch,
  mergeQueueRows,
  queueStats,
  refreshQueueRows,
} from "@/lib/admin-queue";
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_MIME_TYPES,
  deleteVerificationFile,
  getVerificationDownloadUrl,
  isAllowedUploadFile,
  uploadVerificationFile,
  verificationObjectKey,
} from "@/lib/upload";
import {
  canCloseRefund,
  normalizeRefundReference,
} from "@/lib/refund-proof";
import {
  isFutureCoverage,
  type DriverSubscription,
} from "@/lib/driver-subscription";
import { BadgeCheck, Check, Eye, Wallet, X } from "lucide-react";
import { useToast } from "@/components/Toast";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { normalizeRejectionReason } from "@/lib/rejection-reason";
import { capCodePoints } from "@/lib/invisible-controls";

type SubscriptionRow = DriverSubscription & { driverName: string };

const dateFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeStyle: "short",
  // Subscription months are Cairo months; an admin browser in another
  // timezone must not see a shifted submission time.
  timeZone: "Africa/Cairo",
});
const monthFormatter = new Intl.DateTimeFormat("ar-EG", {
  month: "long",
  year: "numeric",
  timeZone: "Africa/Cairo",
});

// Counts/years in Arabic-Indic numerals, matching the rest of the
// Arabic copy (٥٠٠ حرف، ٣٠ ثانية) instead of Latin digits.
function arNum(value: number): string {
  return String(value).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
}

/** Arabic month label for a row's coverage month (plain date, no TZ shift). */
function coverageMonthLabel(row: DriverSubscription): string {
  if (!row.coverage_month) return "الشهر الحالي";
  const [year, month] = row.coverage_month.split("-").map(Number);
  if (!year || !month) return "الشهر الحالي";
  return monthFormatter.format(new Date(Date.UTC(year, month - 1, 15)));
}

/** «شهر ديسمبر ٢٠٢٦» — or just «الشهر الحالي» for the fallback label. */
function coverageMonthPhrase(row: DriverSubscription): string {
  const label = coverageMonthLabel(row);
  return label.startsWith("الشهر") ? label : `شهر ${label}`;
}

/** Arabic count phrases so 1/2 do not read as «١ إثبات مستني». */
function pendingProofLabel(count: number, capped = false): string {
  if (capped) return `${arNum(count)}+ إثبات مستني`;
  if (count === 1) return "إثبات واحد مستني";
  if (count === 2) return "إثباتين مستنيين";
  if (count >= 3 && count <= 10) return `${arNum(count)} إثباتات مستنية`;
  return `${arNum(count)} إثبات مستني`;
}
function cancellationLabel(count: number, capped = false): string {
  if (capped) return `${arNum(count)}+ طلب إلغاء`;
  if (count === 1) return "طلب إلغاء واحد";
  if (count === 2) return "طلبين إلغاء";
  if (count >= 3 && count <= 10) return `${arNum(count)} طلبات إلغاء`;
  return `${arNum(count)} طلب إلغاء`;
}
function oldestProofLabel(count: number): string {
  if (count === 1) return "أقدم إثبات دفع واحد";
  if (count === 2) return "أقدم إثباتين دفع";
  if (count >= 3 && count <= 10) return `أقدم ${arNum(count)} إثباتات دفع`;
  return `أقدم ${arNum(count)} إثبات دفع`;
}
function oldestCancellationLabel(count: number): string {
  if (count === 1) return "أقدم طلب إلغاء واحد";
  if (count === 2) return "أقدم طلبين إلغاء";
  if (count >= 3 && count <= 10) return `أقدم ${arNum(count)} طلبات إلغاء`;
  return `أقدم ${arNum(count)} طلب إلغاء`;
}
function activeSubscriptionLabel(count: number): string {
  if (count === 1) return "اشتراك واحد مفعّل";
  if (count === 2) return "اشتراكين مفعّلين";
  if (count >= 3 && count <= 10) return `${arNum(count)} اشتراكات مفعّلة`;
  return `${arNum(count)} اشتراك مفعّل`;
}
function remainingDaysLabel(count: number): string {
  if (count === 1) return "يوم واحد";
  if (count === 2) return "يومين";
  if (count >= 3 && count <= 10) return `${arNum(count)} أيام`;
  return `${arNum(count)} يوم`;
}

/**
 * Admin queue for driver subscription payments (Taha, 2026-12-15):
 * proof submitted -> view screenshot -> confirm receipt (activates for
 * the period) or reject with a reason the driver sees. Rendered inside
 * the admin verifications page; RLS keeps rows + proof files
 * admin/owner-only.
 */
export default function AdminDriverSubscriptions() {
  const headingId = useId();
  const [rows, setRows] = useState<SubscriptionRow[]>([]);
  const [activeCount, setActiveCount] = useState<number | null>(null);
  // Exact waiting counts per status; null when the count query failed
  // (the pill then falls back to the loaded length, '+' at the cap).
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [cancellationCount, setCancellationCount] = useState<number | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [olderThan24h, setOlderThan24h] = useState<number | null>(null);
  const [queueQuery, setQueueQuery] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Refund proof inputs per row (issue #935): reference text + chosen
  // transfer-proof file. Files live in a ref (not state) keyed by row.
  const [refundRefs, setRefundRefs] = useState<Record<string, string>>({});
  const [refundFileNames, setRefundFileNames] = useState<
    Record<string, string>
  >({});
  const refundFilesRef = useRef<Map<string, File>>(new Map());
  // Destination pin per row, captured when the admin starts a refund
  // close-out (types the reference / picks the proof file): the
  // InstaPay send already happened out-of-band to the number then on
  // the card, and the driver may still correct that number while
  // cancel_requested. Silent refresh must not swap the destination
  // under the started close-out, and mark-sent pins it in the update
  // (review()'s proof-key pin pattern) so a correction landing in
  // the send window 0-rows for a recheck instead of recording the
  // new number as the one paid.
  const refundDestinationPinsRef = useRef<Map<string, string | null>>(
    new Map(),
  );
  const pinRefundDestination = (row: SubscriptionRow) => {
    if (!refundDestinationPinsRef.current.has(row.id)) {
      refundDestinationPinsRef.current.set(
        row.id,
        row.refund_instapay ?? null,
      );
    }
  };
  const [error, setError] = useState<string | null>(null);
  // A failed queue load is not an empty queue: without this the
  // empty-state below claimed «مفيش إثباتات دفع مستنية» next to the
  // load error, an all-clear the failed query never proved.
  const [loadFailed, setLoadFailed] = useState(false);
  // Issue #936 slice 3: success confirmations go to the global Toast.
  const toast = useToast();
  // #943: reject-reason sheet (in-brand, replaces the browser prompt).
  // The action lock is acquired when the sheet opens — the reason is
  // part of the decision and no other row's decision may start under
  // it — and released on cancel or handed to review() on confirm.
  const [rejectTarget, setRejectTarget] = useState<{
    row: SubscriptionRow;
    reason: string;
  } | null>(null);
  const rejectTokenRef = useRef<symbol | null>(null);
  const loadSeqRef = useRef(0);
  // loadMore token: cursor pagination had no epoch/seq guard, so a
  // page resolving after a cross-tab account switch could merge the
  // previous admin's rows into the new identity's queue wherever
  // this component is rendered. Invalidation bumps this; only the
  // current token commits or clears loadingMore.
  const loadMoreSeqRef = useRef(0);
  // Handler epoch (subscription-card #196 pattern): invalidation clears
  // rows and the admin page unmounts this queue, but an in-flight
  // review/refund/proof-view would still execute its write (or open the
  // proof) under the new live session. Capture + stale-guard handlers.
  const identityEpochRef = useRef(0);
  // In-flight proof views, keyed epoch:row:proofKey (refund-proof
  // viewer pattern): a double-tap spawned twin tabs and minted twin
  // signed URLs for the same InstaPay proof. Keyed per entity so a
  // different row's proof is never blocked by another row's fetch,
  // and a stale identity's finally only deletes its own key.
  const viewingProofKeysRef = useRef<Set<string>>(new Set());
  // Confirm/reject/refund are money decisions sharing one busyId and
  // one error slot, but each button disabled only its own
  // row: acting on driver B while A's decision was in flight ran
  // both handlers, B overwrote busyId, and A finishing cleared it
  // while B was still running — re-enabling B for a duplicate submit
  // whose 0-row status-guard result grafted a state-changed error
  // over the success toast. One synchronous lock for both write
  // handlers (matches/subscription-card pattern); token-checked
  // release so a stale finally never clears a newer action's lock.
  // viewProof stays out of this write lock: it is a read-only signed
  // URL (its own per-proof twin-tab guard is viewingProofKeysRef).
  const actionLockRef = useRef<symbol | null>(null);
  const acquireAction = () => {
    if (actionLockRef.current !== null) return null;
    const token = Symbol("admin-subscription-action");
    actionLockRef.current = token;
    return token;
  };
  const releaseAction = (token: symbol) => {
    if (actionLockRef.current === token) actionLockRef.current = null;
  };

  const load = useCallback(async (silent = false): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    // Silent auto-refresh payload is discarded if a money decision
    // started while the request was in flight — committing then
    // could resurrect/reorder the row being decided.
    const silentBlocked = () =>
      silent && actionLockRef.current !== null;
    const db = getDb();
    if (!db) {
      // Preview only when no backend is configured: seed one pending
      // InstaPay proof so the admin queue card + approve/reject
      // actions are reviewable. Handlers already no-op without a db.
      // A configured backend whose client failed to initialize must
      // NOT seed: a fake pending proof with approve/reject actions
      // looks like a real paid driver awaiting a money decision.
      // Show the load error instead (silent refresh keeps rows).
      if (isBackendConfigured()) {
        if (!silent) {
          setError("مقدرناش نحمّل طلبات الاشتراك. حدّث الصفحة وجرّب تاني.");
          setLoadFailed(true);
          setLoading(false);
        }
        return false;
      }
      if (!silent) {
        setRows([
          {
            id: "preview-subscription-1",
            user_id: "preview-driver-1",
            driverName: "كريم محمد",
            amount_egp: 200,
            status: "proof_submitted",
            proof_s3_key: "subscriptions/preview-driver-1/proof.jpg",
            proof_sha256: null,
            rejection_reason: null,
            submitted_at: new Date().toISOString(),
            reviewed_at: null,
            starts_at: null,
            expires_at: null,
            coverage_month: null,
            created_at: new Date().toISOString(),
          } as SubscriptionRow,
        ]);
        setPendingCount(1);
        setLoading(false);
      }
      return true;
    }
    // Actionable rows only, oldest first (FIFO): reviewing clears rows
    // and the next load brings the following batch. The two actionable
    // statuses get SEPARATE oldest-100 queries: one mixed queue let
    // 100 older cancellations (they clear slowly — an out-of-band
    // refund must be sent first) hide every newer payment proof, so a
    // paid driver was never activated while the page falsely showed
    // «مفيش إثباتات دفع مستنية»; symmetrically 100 older proofs hid
    // refund-owed cancellations. Exact head counts per status keep
    // the pills honest past the cap; a failed count never blocks the
    // queue (null -> loaded length, '+' at the cap). The active count
    // is a separate exact-count query with subscriptionIsActive()'s
    // date semantics (future-dated renewals/expired rows excluded).
    const nowIso = new Date().toISOString();
    const [
      proofResult,
      cancellationResult,
      countResult,
      pendingCountResult,
      cancellationCountResult,
      olderResult,
      disputedResult,
    ] = await Promise.all([
      db
        .from("driver_subscriptions")
        .select("*")
        .eq("status", "proof_submitted")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(100),
      db
        .from("driver_subscriptions")
        .select("*")
        .eq("status", "cancel_requested")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(100),
      db
        .from("driver_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("status", "active")
        .or(`starts_at.is.null,starts_at.lte.${nowIso}`)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
      db
        .from("driver_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("status", "proof_submitted"),
      db
        .from("driver_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("status", "cancel_requested"),
      // Exact SLA count: waiting longer than 24h (issue #946).
      db
        .from("driver_subscriptions")
        .select("id", { count: "exact", head: true })
        .in("status", ["proof_submitted", "cancel_requested"])
        .lt(
          "created_at",
          new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        ),
      // Disputed refunds (issue #935): driver said the money never
      // arrived; admin follow-up / documented re-send happens here.
      db
        .from("driver_subscriptions")
        .select("*")
        .eq("status", "cancelled")
        .not("refund_disputed_at", "is", null)
        .is("refund_received_at", null)
        .order("refund_disputed_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(100),
    ]);
    if (stale() || silentBlocked()) return true;
    if (proofResult.error || cancellationResult.error || disputedResult.error) {
      // Silent failure keeps current rows + feedback; next poll retries.
      if (!silent) {
        setError("مقدرناش نحمّل طلبات الاشتراك. حدّث الصفحة وجرّب تاني.");
        setLoadFailed(true);
        setLoading(false);
      }
      return false;
    }
    const subs = [
      ...((proofResult.data ?? []) as DriverSubscription[]),
      ...((cancellationResult.data ?? []) as DriverSubscription[]),
      ...((disputedResult.data ?? []) as DriverSubscription[]),
    ];
    const names = new Map<string, string>();
    const uniqueIds = [...new Set(subs.map((s) => s.user_id))];
    for (let i = 0; i < uniqueIds.length; i += 50) {
      const { data: profiles, error: namesError } = await db
        .from("user_profiles")
        .select("user_id, full_name")
        .in("user_id", uniqueIds.slice(i, i + 50));
      if (namesError) break;
      for (const p of (profiles ?? []) as Array<{
        user_id: string;
        full_name: string | null;
      }>) {
        names.set(p.user_id, p.full_name ?? "سائق");
      }
    }
    if (stale() || silentBlocked()) return true;
    setActiveCount(countResult.error ? null : (countResult.count ?? 0));
    setPendingCount(
      pendingCountResult.error ? null : (pendingCountResult.count ?? null),
    );
    setCancellationCount(
      cancellationCountResult.error
        ? null
        : (cancellationCountResult.count ?? null),
    );
    setOlderThan24h(olderResult.error ? null : (olderResult.count ?? null));
    const withName = (s: DriverSubscription): SubscriptionRow => ({
      ...s,
      driverName: names.get(s.user_id) ?? "سائق",
    });
    const withNames = subs.map(withName);
    // Silent refresh merges fresh first pages into loaded cursor
    // pages so pagination does not collapse every 30s (#946), and
    // prunes rows resolved elsewhere: a ghost cancellation card
    // still instructs an out-of-band InstaPay refund send.
    setRows((current) => {
      const merged = silent
        ? refreshQueueRows(current, [
            {
              fresh: ((proofResult.data ?? []) as DriverSubscription[]).map(
                withName,
              ),
              inStream: (r) => r.status === "proof_submitted",
            },
            {
              fresh: (
                (cancellationResult.data ?? []) as DriverSubscription[]
              ).map(withName),
              inStream: (r) => r.status === "cancel_requested",
            },
            {
              fresh: ((disputedResult.data ?? []) as DriverSubscription[]).map(
                withName,
              ),
              inStream: (r) =>
                r.status === "cancelled" &&
                Boolean(r.refund_disputed_at) &&
                !r.refund_received_at,
              // Ordered by refund_disputed_at, not (created_at, id).
              pruneBounded: false,
            },
          ])
        : withNames;
      // A started refund close-out keeps the destination it pinned:
      // fresh rows carry any driver correction, but the money was
      // sent to the pinned number, so the card (and the mark-sent
      // pin) must keep showing that one until the decision resolves.
      if (refundDestinationPinsRef.current.size === 0) return merged;
      // Pins for rows that left the queue (resolved/pruned) are dead:
      // drop them so a later row can never inherit a stale freeze.
      const mergedIds = new Set(merged.map((r) => r.id));
      for (const id of refundDestinationPinsRef.current.keys()) {
        if (!mergedIds.has(id)) refundDestinationPinsRef.current.delete(id);
      }
      return merged.map((r) =>
        refundDestinationPinsRef.current.has(r.id)
          ? {
              ...r,
              refund_instapay: refundDestinationPinsRef.current.get(r.id) ?? null,
            }
          : r,
      );
    });
    setLoadFailed(false);
    setLoading(false);
    return true;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // New InstaPay proofs / cancellation requests must appear without a
  // manual reload: this queue loaded once on mount, so an admin tab
  // left open never saw a paid driver's proof and its empty-state
  // all-clear went stale. Silent refresh on a 30s visible-tab poll
  // plus focus/visibility return, only after the first load and
  // never while a decision owns the queue.
  // Shared poller (#939): 30s healthy cadence, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume on
  // online/visible/focus; skipped while a decision owns the queue.
  usePolling(() => load(true), {
    intervalMs: 30_000,
    enabled: !loading,
    refreshOnFocus: true,
    canRun: () => actionLockRef.current === null,
  });

  // Cross-tab sign-out / account switch: rows carry driver names and
  // refund InstaPay numbers, so clear them synchronously and reload
  // under the live identity (RLS returns nothing for a non-admin).
  // The admin page also unmounts this component on invalidation by
  // leaving its "ready" phase; this keeps the component safe wherever
  // it is rendered.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    actionLockRef.current = null;
    rejectTokenRef.current = null;
    setRejectTarget(null);
    setRows([]);
    setQueueQuery("");
    loadMoreSeqRef.current += 1;
    setLoadingMore(false);
    setRefundRefs({});
    setRefundFileNames({});
    refundFilesRef.current.clear();
    refundDestinationPinsRef.current.clear();
    setActiveCount(0);
    setPendingCount(null);
    setCancellationCount(null);
    setBusyId(null);
    setError(null);
    setLoadFailed(false);
    setLoading(true);
    void load();
  });

  async function viewProof(row: SubscriptionRow, key?: string | null) {
    const proofKey = key ?? row.proof_s3_key;
    if (!proofKey) return;
    const epoch = identityEpochRef.current;
    const viewKey = `${epoch}:${row.id}:${proofKey}`;
    if (viewingProofKeysRef.current.has(viewKey)) return;
    viewingProofKeysRef.current.add(viewKey);
    const stale = () => epoch !== identityEpochRef.current;
    let win: Window | null = null;
    try {
      win = window.open("", "_blank");
      if (win) win.opener = null;
      const url = await getVerificationDownloadUrl(proofKey);
      if (stale()) {
        win?.close();
        return;
      }
      if (win) win.location.assign(url);
      else setError("المتصفح منع فتح نافذة جديدة. اسمح بالنوافذ المنبثقة وجرّب تاني.");
    } catch {
      if (win) win.close();
      if (!stale()) setError("مقدرناش نفتح صورة التحويل.");
    } finally {
      viewingProofKeysRef.current.delete(viewKey);
    }
  }

  function openReject(row: SubscriptionRow) {
    // Acquire before the reject sheet opens: the reason is part of
    // the decision, and no other row's decision may start under it.
    const token = acquireAction();
    if (!token) return;
    loadSeqRef.current += 1;
    rejectTokenRef.current = token;
    setRejectTarget({ row, reason: "" });
  }

  function cancelReject() {
    if (rejectTokenRef.current) releaseAction(rejectTokenRef.current);
    rejectTokenRef.current = null;
    setRejectTarget(null);
  }

  function confirmReject() {
    const target = rejectTarget;
    const token = rejectTokenRef.current;
    if (!target || !token) return;
    rejectTokenRef.current = null;
    setRejectTarget(null);
    void review(
      target.row,
      false,
      normalizeRejectionReason(target.reason),
      token,
    );
  }

  async function review(
    row: SubscriptionRow,
    approve: boolean,
    rejectReason?: string,
    heldToken?: symbol,
  ) {
    const token = heldToken ?? acquireAction();
    if (!token) return;
    // Invalidate any silent refresh in flight: its snapshot predates
    // this decision and must not resurrect the decided row. The
    // post-decision load() below starts a fresh sequence.
    loadSeqRef.current += 1;
    try {
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    const db = getDb();
    if (!db) return;
    // Reject reason arrives normalized from the sheet (#943):
    // trimmed, capped at 500 code points, default when empty.
    const reason: string | null = approve
      ? null
      : normalizeRejectionReason(rejectReason ?? "");
    // Account may have switched while the sheet was open: the row is
    // the previous admin's queue, never decide it as the new identity.
    if (stale()) return;
    setBusyId(row.id);
    setError(null);
    // Status guard: this card may be stale (another admin/tab already
    // decided). Without it, rejecting from a stale «قيد المراجعة» card
    // would deactivate a subscription that was already approved and
    // paid for — the DB guard permits admin rejection from any state.
    // Proof-identity guard: a pending driver can re-upload a clearer
    // screenshot, which replaces proof_s3_key on this same row while
    // the status stays proof_submitted — the status guard alone would
    // let this decision land on a proof the admin never saw. Pin the
    // exact key this card loaded (row is the frozen snapshot, so the
    // reject sheet cannot drift it); a replaced proof makes the
    // update 0-row and the state-changed branch below refreshes the
    // queue for a fresh look. Null keys stay decidable only while
    // still null (.is, since .eq never matches NULL).
    const decisionQuery = db
      .from("driver_subscriptions")
      .update(
        approve
          ? { status: "active" }
          : { status: "rejected", rejection_reason: reason },
      )
      .eq("id", row.id)
      .eq("status", "proof_submitted");
    const { data, error: updateError } = await (
      row.proof_s3_key
        ? decisionQuery.eq("proof_s3_key", row.proof_s3_key)
        : decisionQuery.is("proof_s3_key", null)
    ).select("id, status, expires_at");
    if (stale()) return;
    setBusyId(null);
    const updated = ((data ?? []) as Array<{ status: string }>)[0];
    if (updateError) {
      const message = updateError.message ?? "";
      setError(
        message.includes("verified_vehicle_required")
          ? "مش هينفع تفعّل الاشتراك دلوقتي؛ العربية مش موثّقة (قيد المراجعة أو مرفوضة أو مش مضافة). الإثبات هيفضل مستني، والتفعيل بعد التوثيق هيبقى لآخر شهر التغطية المكتوب على الطلب."
          : message.includes("driver_not_verified") ||
              message.includes("student_not_verified")
            ? "مش هينفع تفعّل الاشتراك دلوقتي؛ حساب السائق لسه مش موثّق بالكامل. الإثبات هيفضل مستني لحد ما التوثيق يخلص."
            : "مقدرناش نسجّل القرار. حدّث الصفحة وجرّب تاني.",
      );
      void load();
      return;
    }
    if (!updated || updated.status !== (approve ? "active" : "rejected")) {
      setError(
        "الطلب ده حالته اتغيّرت من ساعة ما فتحت الصفحة — ممكن يكون اتراجع قبل كده. حدّثنا القائمة، راجع الحالة الحالية قبل أي قرار.",
      );
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      await load();
      return;
    }
    toast.success(
      approve
        ? isFutureCoverage(row)
          ? `اتأكد تجديد ${row.driverName} ل${coverageMonthPhrase(row)} — هيشتغل من أول الشهر.`
          : `اتأكد استلام ${row.driverName} واتفعّل اشتراكه لآخر ${coverageMonthPhrase(row)}.`
        : `اترفض إثبات دفع ${row.driverName} واتسجّل السبب.`,
    );
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    await load();
    } finally {
      releaseAction(token);
    }
  }

  if (loading) return <div role="status" aria-busy="true" aria-label="بنحمّل اشتراكات السائقين" className="fs-skel h-36" />;

  // Cursor pagination beyond the first 100 per status (issue #946).
  async function loadMore() {
    const db = getDb();
    if (!db || loadingMore || actionLockRef.current !== null) return;
    const epoch = identityEpochRef.current;
    const seq = ++loadMoreSeqRef.current;
    const stale = () =>
      epoch !== identityEpochRef.current || seq !== loadMoreSeqRef.current;
    setLoadingMore(true);
    try {
      const statuses = ["proof_submitted", "cancel_requested"] as const;
      const pages = await Promise.all(
        statuses.map(async (status) => {
          const stream = rows.filter((r) => r.status === status);
          const cursor = stream[stream.length - 1];
          let query = db
            .from("driver_subscriptions")
            .select("*")
            .eq("status", status)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(100);
          if (cursor) query = query.or(cursorFilter(cursor));
          const { data, error: pageError } = await query;
          if (pageError) throw pageError;
          return (data ?? []) as DriverSubscription[];
        }),
      );
      if (stale()) return;
      const fresh = pages.flat();
      const names = new Map<string, string>();
      const uniqueIds = [...new Set(fresh.map((r) => r.user_id))];
      for (let i = 0; i < uniqueIds.length; i += 50) {
        const { data: profiles, error: namesError } = await db
          .from("user_profiles")
          .select("user_id, full_name")
          .in("user_id", uniqueIds.slice(i, i + 50));
        if (namesError) break;
        for (const profile of (profiles ?? []) as Array<{
          user_id: string;
          full_name: string | null;
        }>) {
          names.set(profile.user_id, profile.full_name ?? "سائق");
        }
      }
      if (stale()) return;
      setRows((current) =>
        mergeQueueRows(
          current,
          fresh.map((r) => ({
            ...r,
            driverName: names.get(r.user_id) ?? "سائق",
          })),
        ),
      );
    } catch {
      if (!stale()) setError("مقدرناش نحمّل اللي بعده. جرّب تاني.");
    } finally {
      if (seq === loadMoreSeqRef.current) setLoadingMore(false);
    }
  }

  const visibleRows = rows.filter((r) =>
    matchesQueueSearch(queueQuery, [r.driverName, r.status]),
  );
  const pending = visibleRows.filter((r) => r.status === "proof_submitted");
  const cancellations = visibleRows.filter(
    (r) => r.status === "cancel_requested",
  );
  const totalWaiting =
    pendingCount !== null && cancellationCount !== null
      ? pendingCount + cancellationCount
      : null;
  // rows also carries disputed-refund rows (separate stream, not in
  // totalWaiting): hasMore/stats must count waiting rows only, or
  // disputed rows inflate the loaded count and hide load-more while
  // waiting rows are still unloaded. Unfiltered by search: paging
  // is over the whole queue, not the searched view.
  const waitingRows = rows.filter(
    (r) => r.status === "proof_submitted" || r.status === "cancel_requested",
  );
  const loadedWaiting = waitingRows.length;
  const disputed = visibleRows.filter(
    (r) => r.status === "cancelled" && r.refund_disputed_at && !r.refund_received_at,
  );

  async function markRefundSent(row: SubscriptionRow) {
    const resend = row.status === "cancelled";
    const reference = normalizeRefundReference(refundRefs[row.id] ?? "");
    const file = refundFilesRef.current.get(row.id) ?? null;
    if ((refundRefs[row.id] ?? "").trim() && !reference) {
      setError("رقم العملية مش مظبوط. راجعه من إيصال إنستاباي واكتبه زي ما هو.");
      return;
    }
    if (!canCloseRefund(row.refund_amount_egp, reference, file ? "pending" : null)) {
      setError(
        "لازم رقم عملية التحويل أو صورة إثبات التحويل قبل ما تقفل الاسترداد — السائق لازم يشوف دليل إن الفلوس اتبعتت.",
      );
      return;
    }
    if (file && (file.size === 0 || file.size > 10 * 1024 * 1024 || !isAllowedUploadFile(file, DOCUMENT_MIME_TYPES))) {
      setError("ملف إثبات التحويل مش صالح. اختار صورة أو PDF لحد ١٠ ميجا.");
      return;
    }
    const token = acquireAction();
    if (!token) return;
    loadSeqRef.current += 1;
    let uploadedKey: string | null = null;
    try {
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    const db = getDb();
    if (!db) return;
    setBusyId(row.id);
    setError(null);
    if (file) {
      const admin = await getSessionUser();
      if (!admin || stale()) return;
      uploadedKey = verificationObjectKey(admin.id, "refund_proof", file);
      const uploaded = await uploadVerificationFile(file, uploadedKey, {
        onActualKey: (key) => { uploadedKey = key; },
      });
      uploadedKey = uploaded.key;
      if (stale()) return;
    }
    const base = db
      .from("driver_subscriptions")
      .update({
        status: "cancelled",
        refund_reference: reference,
        refund_proof_s3_key: uploadedKey,
      })
      .eq("id", row.id);
    // Destination-identity guard (review()'s proof pin, refund side):
    // the driver can correct refund_instapay while cancel_requested,
    // including after the admin sent the money out-of-band to the
    // number this card showed. Pin that exact destination so a
    // correction in the send window makes the update 0-row and the
    // state-changed branch below demands a recheck, instead of
    // closing the row recording the new number as paid. Null stays
    // closable only while still null (.is; .eq never matches NULL).
    const pinnedBase = row.refund_instapay
      ? base.eq("refund_instapay", row.refund_instapay)
      : base.is("refund_instapay", null);
    const { data, error: updateError } = await (resend
      ? pinnedBase
          .eq("status", "cancelled")
          .not("refund_disputed_at", "is", null)
          .is("refund_received_at", null)
      : pinnedBase.eq("status", "cancel_requested")
    ).select("id, status, refund_reference, refund_proof_s3_key, refund_send_count");
    if (stale()) return;
    setBusyId(null);
    const updated = ((data ?? []) as Array<{ status: string }>)[0];
    if (updateError) {
      if (uploadedKey) void deleteVerificationFile(uploadedKey).catch(() => {});
      setError(
        (updateError.message ?? "").includes("refund_proof_required")
          ? "قاعدة البيانات رفضت قفل الاسترداد من غير رقم عملية أو إثبات تحويل جديد."
          : "مقدرناش نسجّل إن الفلوس اتبعتت. حدّث الصفحة وجرّب تاني.",
      );
      void load();
      return;
    }
    if (!updated || updated.status !== "cancelled") {
      if (uploadedKey) void deleteVerificationFile(uploadedKey).catch(() => {});
      // 0-row: another admin/tab already closed this refund. Keeping
      // the stale card invited a second out-of-band InstaPay send to
      // the same driver; drop it and refresh like review() does.
      setError(
        "طلب الإلغاء ده حالته اتغيّرت من ساعة ما فتحت الصفحة — ممكن يكون اتقفل قبل كده. حدّث القائمة، وما تبعتش الفلوس تاني قبل ما تراجع الحالة الحالية.",
      );
      refundDestinationPinsRef.current.delete(row.id);
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      await load();
      return;
    }
    refundDestinationPinsRef.current.delete(row.id);
    refundFilesRef.current.delete(row.id);
    toast.success(
      resend
        ? `اتسجّلت إعادة إرسال استرداد ${row.driverName} برقم العملية والإثبات، وهيوصله تأكيد.`
        : Number(row.refund_amount_egp ?? 0) === 0
          ? `اتقفل طلب إلغاء ${row.driverName} وتم إنهاء اشتراكه من غير مبلغ استرداد متسجّل.`
          : `اتسجّل إن باقي الشهر (${Number(row.refund_amount_egp ?? 0)} جنيه) اتبعت لـ ${row.driverName} مع رقم العملية/الإثبات، واشتراكه اتقفل.`,
    );
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    await load();
    } catch {
      if (uploadedKey) void deleteVerificationFile(uploadedKey).catch(() => {});
      setBusyId(null);
      setError("مقدرناش نرفع إثبات التحويل أو نسجّل الإرسال. جرّب تاني.");
    } finally {
      releaseAction(token);
    }
  }

  function refundProofForm(row: SubscriptionRow) {
    if (Number(row.refund_amount_egp ?? 0) <= 0 && row.status !== "cancelled") {
      return null;
    }
    return (
      <div className="flex flex-col gap-2">
        <label className="text-sm font-bold" htmlFor={`refund-ref-${row.id}`}>
          رقم عملية تحويل الاسترداد أو صورة الإثبات (واحد منهم على الأقل)
        </label>
        <input
          id={`refund-ref-${row.id}`}
          dir="ltr"
          value={refundRefs[row.id] ?? ""}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="رقم العملية من إيصال إنستاباي"
          onChange={(event) => {
            // Cap by code points (DB char_length <= 64), not
            // maxLength's UTF-16 units. IME composition left
            // alone; capped on composition end below.
            const value = (event.nativeEvent as InputEvent).isComposing
              ? event.target.value
              : capCodePoints(event.target.value, 64);
            if (value.trim()) {
              pinRefundDestination(row);
            } else if (!refundFilesRef.current.has(row.id)) {
              refundDestinationPinsRef.current.delete(row.id);
            }
            setRefundRefs((prev) => ({ ...prev, [row.id]: value }));
            setError(null);
          }}
          onCompositionEnd={(event) => {
            const value = capCodePoints(event.currentTarget.value, 64);
            setRefundRefs((prev) => ({ ...prev, [row.id]: value }));
          }}
          className="h-12 w-full rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-1)] px-3 text-left font-bold tabular-nums"
        />
        <label className="tap flex h-12 cursor-pointer items-center justify-center rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-1)] px-4 text-sm font-bold">
          {refundFileNames[row.id]
            ? `إثبات التحويل: ${refundFileNames[row.id]}`
            : "ارفع صورة إثبات تحويل الاسترداد"}
          <input
            type="file"
            accept={DOCUMENT_ACCEPT}
            className="sr-only"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              // Reset unconditionally (every other upload site's
              // pattern): the File lives in refundFilesRef, and identity
              // invalidation clears that ref + names without touching
              // this input — a kept value would make re-picking the
              // same proof fire no change event, leaving no file
              // attached with no feedback.
              event.currentTarget.value = "";
              if (!file) return;
              // Validate at pick like every other upload site; an
              // invalid file used to show its name as accepted and
              // only fail later at mark-refund-sent time.
              if (
                file.size === 0 ||
                file.size > 10 * 1024 * 1024 ||
                !isAllowedUploadFile(file, DOCUMENT_MIME_TYPES)
              ) {
                refundFilesRef.current.delete(row.id);
                setRefundFileNames((prev) => {
                  const next = { ...prev };
                  delete next[row.id];
                  return next;
                });
                setError(
                  "ملف إثبات التحويل مش صالح. اختار صورة أو PDF لحد ١٠ ميجا.",
                );
                return;
              }
              pinRefundDestination(row);
              refundFilesRef.current.set(row.id, file);
              setRefundFileNames((prev) => ({ ...prev, [row.id]: file.name }));
              setError(null);
            }}
          />
        </label>
      </div>
    );
  }

  return (
    <section aria-labelledby={headingId} className="fs-card flex flex-col gap-3 rounded-[20px] p-5">
      <div className="flex items-start gap-3">
        <span className="fs-icon-tile">
          <Wallet aria-hidden="true" className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <div>
        <h2 id={headingId} className="text-[20px] font-bold leading-[1.4] tabular-nums text-[var(--fs-text)]">
          اشتراكات السائقين
          {(pendingCount ?? pending.length) > 0 ? (
            <span className="fs-pill fs-pill-wait ms-2">
              {pendingProofLabel(
                pendingCount ?? pending.length,
                pendingCount === null && pending.length >= 100,
              )}
            </span>
          ) : null}
          {(cancellationCount ?? cancellations.length) > 0 ? (
            <span className="fs-pill fs-pill-wait ms-2">
              {cancellationLabel(
                cancellationCount ?? cancellations.length,
                cancellationCount === null && cancellations.length >= 100,
              )}
            </span>
          ) : null}
        </h2>
        {pending.length > 0 || cancellations.length > 0 ? (
          <p className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
            إثباتات دفع اشتراك السائق (٢٠٠ جنيه إنستاباي عن شهر تقويمي، من غير تجديد تلقائي) وطلبات الإلغاء
            اللي مستنية قرارك. تأكيد الإثبات بيفعّل الاشتراك لآخر شهر
            التغطية المكتوب على كل طلب — التجديد المبكر بيشتغل من أول
            شهر تغطيته لوحده.
          </p>
        ) : null}
        {(() => {
          const pendingTruncated =
            pendingCount !== null && pendingCount > pending.length;
          const cancelTruncated =
            cancellationCount !== null &&
            cancellationCount > cancellations.length;
          if (!pendingTruncated && !cancelTruncated) return null;
          const parts = [
            pendingTruncated ? oldestProofLabel(pending.length) : null,
            cancelTruncated
              ? oldestCancellationLabel(cancellations.length)
              : null,
          ].filter(Boolean);
          return (
            <p className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
              الظاهر هنا {parts.join(" و")} — القايمة بتتحدّث لوحدها كل ٣٠
              ثانية والصفحة ظاهرة، وكل قرار بيجيب اللي بعده.
            </p>
          );
        })()}
        </div>
      </div>

      <AdminQueueOps
        stats={queueStats(waitingRows, totalWaiting)}
        olderThan24h={olderThan24h}
        query={queueQuery}
        onQueryChange={setQueueQuery}
        searchLabel="ابحث باسم السائق"
        hasMore={totalWaiting !== null && totalWaiting > loadedWaiting}
        loadingMore={loadingMore}
        onLoadMore={() => void loadMore()}
      />

      {error ? (
        <p role="alert" className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold text-[var(--fs-danger)]">
          {error}
        </p>
      ) : null}
      {cancellations.map((row) => (
        <article
          key={row.id}
          className="flex flex-col gap-3 rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4"
        >
          <div>
            <h3 className="text-[16px] font-bold text-[var(--fs-amber-text)]">
              {row.driverName} طلب إلغاء الاشتراك — لسه ما اتقفلش
            </h3>
            {Number(row.refund_amount_egp ?? 0) === 0 && row.proof_s3_key ? (
              <p className="mt-1 text-sm leading-6 tabular-nums text-[var(--fs-amber-text)]">
                ده إثبات تجديد {coverageMonthPhrase(row)} اتقفل مع
                إلغاء الاشتراك قبل ما يتأكد. شوف صورة التحويل: لو الـ٢٠٠
                جنيه وصلت فعلًا، رجّعها له على إنستاباي{" "}
                <span dir="ltr" className="font-black tabular-nums">
                  {row.refund_instapay || "رقم إنستاباي مش متسجّل — ما تبعتش قبل ما تتأكد من الرقم من السائق"}
                </span>
                ، وبعدين اقفل الاسترداد من هنا.
              </p>
            ) : (
              <p className="mt-1 text-sm leading-6 tabular-nums text-[var(--fs-amber-text)]">
                ابعت له {Number(row.refund_amount_egp ?? 0)} جنيه على
                إنستاباي{" "}
                <span dir="ltr" className="font-black tabular-nums">
                  {row.refund_instapay || "رقم إنستاباي مش متسجّل — ما تبعتش قبل ما تتأكد من الرقم من السائق"}
                </span>{" "}
                — ده باقي {coverageMonthPhrase(row)} (
                {remainingDaysLabel(Number(row.refund_days_remaining ?? 0))}).
                بعد ما
                تبعت، دوس الزرار عشان الاشتراك يتقفل والسائق يشوف
                التأكيد.
              </p>
            )}
          </div>
          {row.proof_s3_key ? (
            <button
              type="button"
              onClick={() => void viewProof(row)}
              aria-label={`شوف صورة تحويل ${row.driverName}`}
              className="tap flex h-[52px] w-full items-center justify-center gap-1.5 rounded-2xl bg-[var(--fs-surface-2)] px-4 font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
            >
              <Eye aria-hidden="true" className="h-4 w-4" strokeWidth={2.4} />
              شوف صورة التحويل
            </button>
          ) : null}
          {refundProofForm(row)}
          <button
            type="button"
            disabled={busyId !== null}
            aria-busy={busyId === row.id}
            aria-label={
              Number(row.refund_amount_egp ?? 0) === 0
                ? `اقفل طلب إلغاء واشتراك ${row.driverName}`
                : `بعتّ الفلوس، اقفل اشتراك ${row.driverName}`
            }
            onClick={() => void markRefundSent(row)}
            className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-50"
          >
            {busyId === row.id
              ? "بنسجّل..."
              : Number(row.refund_amount_egp ?? 0) === 0
                ? "اقفل طلب الإلغاء والاشتراك"
                : "بعتّ الفلوس، اقفل الاشتراك"}
          </button>
        </article>
      ))}

      {disputed.map((row) => (
        <article
          key={row.id}
          className="flex flex-col gap-3 rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4"
        >
          <div>
            <h3 className="text-[16px] font-bold text-[var(--fs-danger)]">
              {row.driverName} بيقول الاسترداد موصلوش
            </h3>
            <p className="mt-1 text-sm leading-6 tabular-nums text-[var(--fs-text)]">
              المبلغ {Number(row.refund_amount_egp ?? 0)} جنيه
              {row.refund_reference
                ? `، رقم العملية المسجّل ${row.refund_reference}`
                : "، ومفيش رقم عملية مسجّل (إرسال قديم)"}
              {row.refund_sent_at
                ? `، اتبعت ${dateFormatter.format(new Date(row.refund_sent_at))}`
                : ""}
              . راجع التحويل الأول، وما تعيدش الإرسال غير لو متأكد إن
              الفلوس موصلتش — إعادة الإرسال بتتسجّل برقم عملية أو
              إثبات جديد.
            </p>
          </div>
          {row.refund_proof_s3_key ? (
            <button
              type="button"
              onClick={() => void viewProof(row, row.refund_proof_s3_key)}
              className="tap flex h-[52px] w-full items-center justify-center gap-1.5 rounded-2xl bg-[var(--fs-surface-2)] px-4 font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
            >
              <Eye aria-hidden="true" className="h-4 w-4" strokeWidth={2.4} />
              شوف إثبات تحويل الاسترداد
            </button>
          ) : null}
          {refundProofForm(row)}
          <button
            type="button"
            disabled={busyId !== null}
            aria-busy={busyId === row.id}
            onClick={() => void markRefundSent(row)}
            className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-50"
          >
            {busyId === row.id
              ? "بنسجّل..."
              : "راجعت التحويل — إعادة إرسال موثّقة"}
          </button>
        </article>
      ))}
      {pending.length === 0 ? (
        <p className="fs-c-empty-inline">
          <BadgeCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--fs-accent-text)]" strokeWidth={2.2} />
          {loadFailed
            ? "مقدرناش نحمّل إثباتات الدفع المستنية — حدّث الصفحة قبل ما تعتبر القائمة فاضية."
            : pendingCount !== null && pendingCount > 0
              ? "فيه إثباتات دفع مستنية المراجعة بس مقدرناش نعرضها دلوقتي — حدّث الصفحة."
              : "مفيش إثباتات دفع مستنية المراجعة دلوقتي — القايمة بتتحدّث لوحدها كل ٣٠ ثانية والصفحة ظاهرة."}
          {activeCount !== null && activeCount > 0
            ? ` فيه ${activeSubscriptionLabel(activeCount)} حاليًا.`
            : ""}
        </p>
      ) : (
        pending.map((row) => (
          <article
            key={row.id}
            className="flex flex-col gap-3 rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-[16px] font-bold text-[var(--fs-text)]">
                  {row.driverName}
                </h3>
                {row.id.startsWith("preview-") ? (
                  <p className="mt-1 text-sm font-bold leading-6 text-[var(--fs-danger)]">
                    وضع المعاينة: ده طلب تجريبي مش إثبات دفع حقيقي،
                    وأي تأكيد أو رفض هنا مش هيتحفظ.
                  </p>
                ) : null}
                <p className="mt-1 text-sm tabular-nums text-[var(--fs-text-muted)]">
                  {isFutureCoverage(row)
                    ? `تجديد ${coverageMonthPhrase(row)}`
                    : `اشتراك ${coverageMonthPhrase(row)}`}{" "}
                  · {row.amount_egp} جنيه
                  {row.submitted_at &&
                  !Number.isNaN(new Date(row.submitted_at).getTime()) ? (
                    <>
                      {" "}
                      · اتبعت{" "}
                      <time dateTime={row.submitted_at ?? undefined}>
                        {dateFormatter.format(new Date(row.submitted_at))}
                      </time>
                    </>
                  ) : row.submitted_at ? (
                    " · تاريخ الإرسال مش معروف"
                  ) : (
                    ""
                  )}
                </p>
              </div>
              <span className="fs-pill fs-pill-wait shrink-0">
                {isFutureCoverage(row) ? "تجديد مبكر" : "قيد المراجعة"}
              </span>
            </div>
            {!row.proof_s3_key ? (
              <p className="text-sm font-bold leading-6 text-[var(--fs-danger)]">
                الطلب ده مالوش صورة تحويل مرفقة، فمش هينفع نأكّد الاستلام
                من هنا — ارفضه بسبب يخلّي السائق يرفع الإثبات، أو راجع
                التحويل بره النظام الأول.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {row.proof_s3_key ? (
              <button
                type="button"
                onClick={() => void viewProof(row)}
                aria-label={`شوف صورة تحويل ${row.driverName}`}
                className="tap flex h-[52px] flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[var(--fs-surface-1)] px-4 font-bold text-[var(--fs-brand-text)] transition active:scale-[0.985]"
              >
                <Eye aria-hidden="true" className="h-4 w-4" strokeWidth={2.4} />
                شوف صورة التحويل
              </button>
              ) : null}
              <button
                type="button"
                disabled={busyId !== null || !row.proof_s3_key}
                aria-busy={busyId === row.id}
                aria-label={`أكّد استلام وفعّل اشتراك ${row.driverName}`}
                onClick={() => void review(row, true)}
                className="tap flex h-[52px] flex-[1.4] items-center justify-center gap-1.5 rounded-2xl border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-4 font-bold text-[var(--fs-success-text)] transition active:scale-[0.985] disabled:opacity-50"
              >
                <Check aria-hidden="true" className="h-5 w-5" strokeWidth={2.6} />
                {busyId === row.id ? "بنسجّل..." : "أكّد الاستلام وفعّل"}
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                aria-busy={busyId === row.id}
                aria-label={`ارفض إثبات دفع ${row.driverName}`}
                onClick={() => openReject(row)}
                className="tap flex h-[52px] flex-1 items-center justify-center gap-1.5 rounded-2xl border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] px-4 font-bold text-[var(--fs-danger)] transition active:scale-[0.985] disabled:opacity-50"
              >
                <X aria-hidden="true" className="h-5 w-5" strokeWidth={2.6} />
                ارفض
              </button>
            </div>
          </article>
        ))
      )}
      <ConfirmSheet
        open={rejectTarget !== null}
        title="رفض إثبات الدفع؟"
        description="اكتب سبب الرفض — هيظهر للسائق زي ما هو بعد حذف المسافات من الطرفين، وبحد أقصى ٥٠٠ حرف (الزيادة هتتقص). سيبه فاضي وهنستخدم: إثبات الدفع مش واضح. ارفع صورة أوضح."
        confirmLabel="ارفض الإثبات"
        cancelLabel="إلغاء"
        severity="destructive"
        initialFocus="children"
        onCancel={cancelReject}
        onConfirm={confirmReject}
      >
        <label
          htmlFor="admin-reject-reason"
          className="mb-1.5 block text-sm font-bold text-[var(--fs-text)]"
        >
          سبب الرفض
        </label>
        <textarea
          id="admin-reject-reason"
          value={rejectTarget?.reason ?? ""}
          onChange={(event) =>
            setRejectTarget((prev) =>
              prev
                ? {
                    ...prev,
                    // Cap by code points (DB char_length <= 500),
                    // not maxLength's UTF-16 units. IME
                    // composition left alone; capped on
                    // composition end below.
                    reason: (event.nativeEvent as InputEvent).isComposing
                      ? event.target.value
                      : capCodePoints(event.target.value, 500),
                  }
                : prev,
            )
          }
          onCompositionEnd={(event) =>
            setRejectTarget((prev) =>
              prev
                ? {
                    ...prev,
                    reason: capCodePoints(event.currentTarget.value, 500),
                  }
                : prev,
            )
          }
          rows={3}
          placeholder="إثبات الدفع مش واضح. ارفع صورة أوضح."
          className="w-full rounded-2xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-2)] px-4 py-3 text-sm leading-6 text-[var(--fs-text)] outline-none placeholder:text-[var(--fs-text-muted)] focus:ring-2 focus:ring-[var(--fs-brand-text)]"
        />
      </ConfirmSheet>
    </section>
  );
}

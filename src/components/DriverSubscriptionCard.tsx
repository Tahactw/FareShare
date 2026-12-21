"use client";

import { type ChangeEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { getDb, isBackendConfigured } from "@/lib/backend";
import { usePolling } from "@/lib/usePolling";
import Link from "next/link";
import { Check, Copy, ShieldCheck, Upload } from "lucide-react";
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_MIME_TYPES,
  isAllowedUploadFile,
  deleteVerificationFile,
  getVerificationDownloadUrl,
  uploadVerificationFile,
  verificationObjectKey,
  type UploadStage,
} from "@/lib/upload";
import { normalizeRefundDestination } from "@/lib/normalize-digits";
import { capCodePoints } from "@/lib/invisible-controls";
import { refundProofState } from "@/lib/refund-proof";
import { useToast } from "@/components/Toast";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  DRIVER_SUBSCRIPTION,
  coveringSubscription,
  daysRemainingInMonth,
  futureActiveSubscription,
  isCurrentCoverage,
  isFutureCoverage,
  proofFileSha256,
  refundEstimate,
  renewalWindowOpen,
  type DriverSubscription,
} from "@/lib/driver-subscription";
import {
  driverPublishable,
  type DriverEligibility,
} from "@/lib/driver-eligibility";
import {
  renewalReminderDue,
  subscriptionHasExpired,
} from "@/lib/subscription-renewal-reminder";

const dateFormatter = new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium" });
// Subscription starts_at is the first instant of a Cairo month
// (22:00 UTC on the previous month's last day); formatting it in a
// non-Cairo device timezone would show the previous month's last day.
// refund_sent_at is a real event timestamp and stays on dateFormatter.
const cairoDateFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeZone: "Africa/Cairo",
});
const monthFormatter = new Intl.DateTimeFormat("ar-EG", {
  month: "long",
  year: "numeric",
  timeZone: "Africa/Cairo",
});
const dayMonthFormatter = new Intl.DateTimeFormat("ar-EG", {
  day: "numeric",
  month: "long",
  timeZone: "Africa/Cairo",
});
const moneyFormatter = new Intl.NumberFormat("ar-EG", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function formatDate(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : dateFormatter.format(date);
}

function formatCairoDate(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : cairoDateFormatter.format(date);
}

function formatDayMonth(value: string | null, endOfCoverage = false): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  // expires_at is the coverage boundary; the last covered Cairo day is
  // the instant just before it when it lands on the next month's start.
  return dayMonthFormatter.format(
    endOfCoverage ? new Date(date.getTime() - 1) : date,
  );
}

// Gemini driver batch: remaining-days grammar. Date math audited —
// daysRemaining counts today through the last covered day inclusive
// (١٦ ديسمبر → ٣١ ديسمبر = ١٦ يوم), matching the «لحد» date.
function remainingDaysText(days: number): string {
  if (days <= 0) return "آخر يوم في الاشتراك";
  if (days === 1) return "فاضل يوم واحد";
  if (days === 2) return "فاضل يومين";
  if (days <= 10) return `فاضل ${moneyFormatter.format(days)} أيام`;
  return `فاضل ${moneyFormatter.format(days)} يوم`;
}

// Gemini disclosure grammar (2026-12-17): days received, not days left.
function receivedDaysText(days: number): string {
  if (days === 1) return "يوم واحد";
  if (days === 2) return "يومين";
  if (days <= 10) return `${moneyFormatter.format(days)} أيام`;
  return `${moneyFormatter.format(days)} يوم`;
}

function cairoTodayParts(): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((x) => x.type === t)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function formatMoney(value: number): string {
  return `${moneyFormatter.format(value)} جنيه`;
}

/** Arabic month label for a row's coverage month (plain date, no TZ shift). */
function coverageMonthLabel(sub: DriverSubscription | null): string {
  if (!sub?.coverage_month) return "الشهر الجاي";
  const [year, month] = sub.coverage_month.split("-").map(Number);
  if (!year || !month) return "الشهر الجاي";
  return monthFormatter.format(new Date(Date.UTC(year, month - 1, 15)));
}

/**
 * Driver subscription panel (Taha, 2026-12-15): 200 EGP monthly, no
 * commission — the driver keeps the whole fare in cash from riders.
 * Shows status/month/dates/days remaining, proof upload when payment
 * is due, early renewal for next month in the last 10 days (separate
 * renewal row, so rollover never blocks the driver), and
 * cancel-anytime with a pro-rata refund of the remaining days
 * (server computes the real amount; this only estimates).
 */
export default function DriverSubscriptionCard({
  userId,
  eligibility = null,
  driverStatus = "verified",
}: {
  userId: string;
  eligibility?: DriverEligibility | null;
  driverStatus?: string;
}) {
  // Suspended/rejected drivers keep money management (status, cancel,
  // pro-rata refund, proof status) but never see a pay/renewal/publish
  // prompt: re-uploading documents cannot lift a suspension, and
  // selling another month to a driver who cannot publish strands his
  // money (Gemini GO-WITH-EDITS 2026-12-17).
  const manageOnly =
    driverStatus === "suspended" || driverStatus === "rejected";
  const headingId = useId();
  const toast = useToast();
  const [rows, setRows] = useState<DriverSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState<UploadStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [refundInstapay, setRefundInstapay] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [refundEditOpen, setRefundEditOpen] = useState(false);
  const [refundEditValue, setRefundEditValue] = useState("");
  const [savingRefundEdit, setSavingRefundEdit] = useState(false);
  const [refundReceiptBusy, setRefundReceiptBusy] = useState(false);
  // Two-step refund destination confirmation (issue #841): the first
  // tap only validates and pins {target row, canonical destination}
  // here; nothing is written until the driver explicitly confirms
  // the exact destination shown back to him. Backing out clears it
  // and writes nothing. The target id is pinned so a refreshed or
  // swapped row can never be confirmed against a stale destination.
  const [cancelConfirm, setCancelConfirm] = useState<{
    targetId: string;
    destination: string;
  } | null>(null);
  const [refundEditConfirm, setRefundEditConfirm] = useState<{
    targetId: string;
    destination: string;
  } | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const copyTimerRef = useRef<number | null>(null);
  const loadSeqRef = useRef(0);
  // Bumped on every identity change so an in-flight proof upload or
  // cancel from the previous account cannot graft its result (sub row,
  // error/feedback banners, busy flags) onto the new account's card.
  const identityEpochRef = useRef(0);
  // Epoch of the refund-proof tab currently fetching its signed URL,
  // so a double-click cannot spawn twin tabs (the blank tab opens
  // synchronously, before the fetch resolves) and a stale fetch never
  // clears a newer identity's guard.
  const viewingProofEpochRef = useRef<number | null>(null);

  // Proof upload and cancel are mutually exclusive money actions and
  // render together (active month + renewal proof). State-only
  // disabling lets a slow proof upload race a cancel-confirm: the
  // fresh proof INSERT would land after the cancel cascade and
  // escape it, leaving a live proof in the admin queue for a driver
  // who cancelled and awaits his refund. One synchronous lock for
  // both handlers (matches/auth pattern); token-checked release so
  // a stale finally never clears a newer action's lock.
  const actionLockRef = useRef<symbol | null>(null);
  const acquireAction = () => {
    if (actionLockRef.current !== null) return null;
    const token = Symbol("subscription-action");
    actionLockRef.current = token;
    return token;
  };
  const releaseAction = (token: symbol) => {
    if (actionLockRef.current === token) actionLockRef.current = null;
  };

  // Mirror for the silent-refresh commit guard below: a background
  // refresh that started before the cancel form opened must not swap
  // rows underneath the driver's typed refund InstaPay.
  const cancelOpenRef = useRef(false);
  useEffect(() => {
    cancelOpenRef.current = cancelOpen;
  }, [cancelOpen]);

  const load = useCallback(
    async (silent = false): Promise<boolean> => {
      const seq = ++loadSeqRef.current;
      const stale = () => seq !== loadSeqRef.current;
      const db = getDb();
      if (!db) {
        if (!isBackendConfigured()) {
          // Preview seed (Gemini strong round 7): active subscription
          // inside the renewal window, so the card shows days
          // remaining + InstaPay/copy + receipt upload together.
          // Unconfigured backend only — never on a configured outage.
          if (!stale()) {
            const now = new Date();
            const coverage = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
            setRows([
              {
                id: "preview-subscription",
                user_id: userId,
                amount_egp: DRIVER_SUBSCRIPTION.amountEgp,
                status: "active",
                proof_s3_key: "preview-proof",
                proof_sha256: null,
                rejection_reason: null,
                submitted_at: now.toISOString(),
                reviewed_at: now.toISOString(),
                starts_at: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
                expires_at: new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000).toISOString(),
                coverage_month: coverage,
                created_at: now.toISOString(),
                cancel_requested_at: null,
                refund_instapay: null,
                refund_amount_egp: null,
                refund_days_remaining: null,
                refund_sent_at: null,
                refund_reference: null,
                refund_proof_s3_key: null,
                refund_received_at: null,
                refund_disputed_at: null,
                refund_send_count: 0,
                cancelled_at: null,
              },
            ]);
            setLoadFailed(false);
            setLoading(false);
          }
          return true;
        }
        // getDb() is also null when the backend IS configured but
        // client initialization failed. Falling through with rows=[]
        // would render «لسه ما اتفعّلش» + the pay prompt on an unknown
        // state — the double-pay risk guarded below for query errors.
        // Only a truly unconfigured backend is preview; a configured
        // failure gets the honest load error + retry. Silent refresh
        // keeps current rows, matching the query-failure path.
        if (!stale()) {
          if (isBackendConfigured() && !silent) setLoadFailed(true);
          setLoading(false);
        }
        return false;
      }
      // Latest few rows: current month + next month's renewal can
      // coexist, so a single latest row would misread the state.
      const { data, error: loadError } = await db
        .from("driver_subscriptions")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(4);
      if (stale()) return true;
      // Silent (background) refresh: never commit over an in-flight
      // proof-upload/cancel action or an open cancel form, and never
      // replace a good card with the error screen on a transient
      // poll failure — the next tick retries.
      if (silent && (actionLockRef.current !== null || cancelOpenRef.current)) {
        return true;
      }
      // A failed read must never render as «لسه ما اتفعّلش» with the pay
      // prompt: an already-active (or proof-pending) driver could pay a
      // second time. Unknown state gets an honest error + retry instead.
      if (loadError) {
        if (!silent) setLoadFailed(true);
      } else {
        setLoadFailed(false);
        setRows((data ?? []) as DriverSubscription[]);
      }
      setLoading(false);
      return !loadError;
    },
    [userId],
  );

  // Admin-driven transitions (proof confirm/reject, refund sent after
  // cancel_requested) must appear without a manual reload: a driver
  // who just uploaded his proof and stays on this page otherwise
  // stares at «قيد المراجعة» forever although the copy promises
  // «هنبلغك أول ما يتأكد». Mirror the summary page: visible-tab poll
  // while a row waits on admin + silent refresh on focus/visibility
  // return (catches out-of-band changes in any state).
  const awaitingAdmin = rows.some(
    (row) => row.status === "proof_submitted" || row.status === "cancel_requested",
  );
  // Shared poller (#939): 10s poll while awaiting admin, focus/
  // visibility/online refresh in any state, failure backoff with
  // jitter, zero requests offline/hidden; skipped while an action
  // or the cancel form owns the card.
  usePolling(() => load(true), {
    intervalMs: awaitingAdmin ? 10_000 : null,
    refreshOnFocus: true,
    canRun: () => actionLockRef.current === null && !cancelOpenRef.current,
  });

  useEffect(() => {
    // Identity changed (cross-tab account switch re-renders this card
    // with the new userId): the previous driver's subscription, refund
    // InstaPay and cancel/proof actions must clear synchronously, not
    // stay actionable until the refetch resolves.
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    actionLockRef.current = null;
    setRows([]);
    setLoadFailed(false);
    setUploading(false);
    setError(null);
    setFeedback(null);
    setCancelOpen(false);
    setRefundInstapay("");
    setCancelling(false);
    setCancelConfirm(null);
    setRefundEditOpen(false);
    setRefundEditValue("");
    setSavingRefundEdit(false);
    setRefundEditConfirm(null);
    setRefundReceiptBusy(false);
    setCopyState("idle");
    setLoading(true);
    void load();
  }, [load]);

  /**
   * Upload a payment proof. `target` is the existing pending/rejected
   * row to resubmit on (in place, never a duplicate row); null opens
   * a fresh cycle — the DB guard assigns its coverage month (current
   * month, or next month when renewing early).
   */
  async function handleProofSelected(
    event: ChangeEvent<HTMLInputElement>,
    target: DriverSubscription | null,
  ) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size === 0) {
      setError("الملف ده فاضي. اختار صورة التحويل أو ملف PDF فيه الإثبات.");
      input.value = "";
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("الملف كبير. اختار صورة أو PDF لحد ١٠ ميجا.");
      input.value = "";
      return;
    }
    if (!isAllowedUploadFile(file, DOCUMENT_MIME_TYPES)) {
      setError(
        "نوع الملف ده مش مدعوم. ارفع صورة JPG أو PNG أو WebP أو HEIC، أو ملف PDF.",
      );
      input.value = "";
      return;
    }
    const token = acquireAction();
    if (!token) {
      // A cancel (or another upload) is already in flight. Reset the
      // input so re-picking the same screenshot fires change again.
      input.value = "";
      setError("في عملية شغالة دلوقتي، استنى تخلص وجرّب تاني.");
      return;
    }
    const epoch = identityEpochRef.current;
    const current = () => epoch === identityEpochRef.current;
    setCancelOpen(false);
    setUploading(true);
    setUploadStage(null);
    setError(null);
    setFeedback(null);
    // Provisional key: a PNG encode-fallback upload lands under a
    // truthful .png key instead — record/clean up the actual key.
    let objectKey = verificationObjectKey(userId, "subscription_proof", file);
    try {
      const db = getDb();
      if (!db) throw new Error("Database unavailable");
      // Fingerprint before upload (issue #940): the row write carries
      // it and the DB unique index rejects a screenshot already spent
      // on another live cycle, so a duplicate never reaches admin.
      const proofSha256 = await proofFileSha256(file);
      const uploaded = await uploadVerificationFile(file, objectKey, {
        onStage: setUploadStage,
        onActualKey: (key) => { objectKey = key; },
      });
      objectKey = uploaded.key;
      setUploadStage(null);
      // Identity switched mid-upload: writing now would attach this
      // account's proof file to the new account's cycle (the insert
      // guard forces user_id to the live session). Stop before the
      // write; the orphaned upload is left for storage cleanup.
      if (!current()) return;
      let saved: DriverSubscription;
      if (target) {
        const { data, error: updateError } = await db
          .from("driver_subscriptions")
          .update({ proof_s3_key: objectKey, proof_sha256: proofSha256 })
          .eq("id", target.id)
          .select("*")
          .single();
        if (updateError) throw updateError;
        saved = data as DriverSubscription;
      } else {
        const { data, error: insertError } = await db
          .from("driver_subscriptions")
          .insert({
            user_id: userId,
            proof_s3_key: objectKey,
            proof_sha256: proofSha256,
          })
          .select("*")
          .single();
        if (insertError) throw insertError;
        saved = data as DriverSubscription;
      }
      // The guard trigger can silently keep the old status (e.g. the
      // cycle was activated/cancelled in another tab between load and
      // upload). Only claim «وصلنا إثبات الدفع» when the stored row
      // really is proof_submitted with this exact proof key.
      if (!current()) return;
      // Quota: a replaced proof orphans the old object and each orphan
      // eats the 25-object storage cap; delete it once the new key is
      // recorded (best effort, referenced-proof delete guard allows it
      // only after the row points at the new key).
      if (target?.proof_s3_key && target.proof_s3_key !== objectKey) {
        void deleteVerificationFile(target.proof_s3_key).catch(() => {});
      }
      if (saved.status !== "proof_submitted" || saved.proof_s3_key !== objectKey) {
        // The guard kept the old row, so the just-uploaded file is
        // referenced by nothing — clean it up best-effort instead of
        // leaving it to burn the per-user storage quota.
        void deleteVerificationFile(objectKey).catch(() => {});
        void load();
        setError(
          "حالة اشتراكك اتغيّرت أثناء الرفع، فالإثبات ده ما اتسجّلش للمراجعة. حدّث الصفحة وشوف حالتك الحالية قبل ما ترفع تاني.",
        );
        return;
      }
      void load();
      // Issue #936 slice 2: short global confirmation; the card's own
      // pending-proof status below carries the review details, so the
      // long inline duplicate is gone.
      toast.success(
        isFutureCoverage(saved)
          ? `وصلنا إثبات تجديد شهر ${coverageMonthLabel(saved)} — بيتراجع دلوقتي`
          : "وصلنا إثبات الدفع — بيتراجع دلوقتي",
      );
    } catch (err) {
      // If the upload landed but the row write failed, the file is
      // orphaned — clean it up best-effort (delete policy is
      // fail-closed for referenced keys, so this cannot remove a
      // proof a row actually points at).
      void deleteVerificationFile(objectKey).catch(() => {});
      if (current()) {
        const message = err instanceof Error ? err.message : String(err);
        setError(
          message.includes("idx_driver_subscriptions_proof_sha256")
            ? "الإثبات ده مستخدم قبل كده — ارفع إيصال التحويل الجديد"
            : message.includes("subscription_cancel_pending")
              ? "مش هينفع تبعت إثبات تجديد طول ما في طلب إلغاء واسترداد شغال."
              : message.includes("student_not_verified")
              ? "مش هنقدر نسجّل إثبات الدفع دلوقتي لأن توثيق حسابك كطالب لسه مش مكتمل. ماتدفعش تاني؛ لو حوّلت الـ ٢٠٠ جنيه بالفعل، احتفظ بإيصال التحويل وكمّل توثيق حسابك الأول."
              : message.includes("verified_vehicle_required")
                ? "مش هنقدر نسجّل إثبات الدفع دلوقتي لأن حسابك محتاج عربية متوثّقة الأول. ماتدفعش تاني؛ لو حوّلت الـ ٢٠٠ جنيه بالفعل، احتفظ بإيصال التحويل وراجع بيانات عربيتك الأول."
                : /upload_url_failed:(401|403)/.test(message)
                  ? "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني."
                  : message.includes("upload_url_failed:413")
                    ? "الملف كبير. اختار صورة أو PDF لحد ١٠ ميجا."
                    : "مقدرناش نسجّل إثبات الدفع. اتأكد من النت أو سجّل دخول تاني وجرّب تاني — ولو حوّلت فعلاً ما تحوّلش تاني، ارفع نفس الإيصال.",
        );
      }
    } finally {
      releaseAction(token);
      if (current()) setUploading(false);
      input.value = "";
    }
  }


  // Shared rejection copy: say exactly what shape is expected, since
  // this destination is where the money goes (issue #841).
  const refundDestinationError =
    "اكتب رقم موبايل مصري صح (01 وبعده ٩ أرقام) أو حساب إنستاباي بصيغة name@instapay — ده اللي الاسترداد هيروح له، فاتأكد منه رقم رقم.";

  // Step 1 of both flows: validate inline and pin the confirmation.
  // No write happens here; the handlers below run only from the
  // explicit confirm step and re-validate before writing.
  function requestCancelConfirm(target: DriverSubscription) {
    const destination = normalizeRefundDestination(refundInstapay);
    if (!destination) {
      setCancelConfirm(null);
      setError(refundDestinationError);
      return;
    }
    setError(null);
    setCancelConfirm({ targetId: target.id, destination });
  }

  function requestRefundEditConfirm(target: DriverSubscription) {
    const destination = normalizeRefundDestination(refundEditValue);
    if (!destination) {
      setRefundEditConfirm(null);
      setError(refundDestinationError);
      return;
    }
    setError(null);
    setRefundEditConfirm({ targetId: target.id, destination });
  }

  async function handleRefundEdit(
    target: DriverSubscription,
    confirmed: { targetId: string; destination: string } | null,
  ) {
    // Write exactly what the confirmation step showed: the pinned
    // destination for the pinned row, re-validated — never a live
    // input value that could have changed after confirming.
    const destination = confirmed
      ? normalizeRefundDestination(confirmed.destination)
      : null;
    if (
      !confirmed ||
      !destination ||
      destination !== confirmed.destination ||
      confirmed.targetId !== target.id
    ) {
      setRefundEditConfirm(null);
      setError(refundDestinationError);
      return;
    }
    const token = acquireAction();
    if (!token) {
      setError("في عملية شغالة دلوقتي، استنى تخلص وجرّب تاني.");
      return;
    }
    const epoch = identityEpochRef.current;
    const current = () => epoch === identityEpochRef.current;
    setSavingRefundEdit(true);
    setError(null);
    setFeedback(null);
    try {
      const db = getDb();
      if (!db) throw new Error("Database unavailable");
      const { data, error: updateError } = await db
        .from("driver_subscriptions")
        .update({ refund_instapay: destination })
        .eq("id", target.id)
        .eq("status", "cancel_requested")
        .select("*")
        .single();
      if (updateError) throw updateError;
      const updated = data as DriverSubscription;
      if (updated.refund_instapay !== destination) {
        throw new Error("refund destination not recorded");
      }
      if (!current()) return;
      void load();
      setRefundEditOpen(false);
      setRefundEditConfirm(null);
      setFeedback("تم حفظ رقم إنستا باي الجديد.");
    } catch {
      if (current()) {
        setError("مقدرناش نحفظ الرقم الجديد. اتأكد من النت أو سجّل دخول تاني وجرّب تاني.");
      }
    } finally {
      releaseAction(token);
      if (current()) setSavingRefundEdit(false);
    }
  }

  async function handleCancel(
    target: DriverSubscription,
    confirmed: { targetId: string; destination: string } | null,
  ) {
    // Validate + canonicalize before storing: Arabic-Indic digits
    // become ASCII, +20 becomes the local 01 form, and only an
    // Egyptian mobile or a name@instapay handle is accepted — the
    // admin copies this value verbatim into InstaPay (issue #841).
    const destination = confirmed
      ? normalizeRefundDestination(confirmed.destination)
      : null;
    if (
      !confirmed ||
      !destination ||
      destination !== confirmed.destination ||
      confirmed.targetId !== target.id
    ) {
      setCancelConfirm(null);
      setError(refundDestinationError);
      return;
    }
    const token = acquireAction();
    if (!token) {
      setError("في عملية شغالة دلوقتي، استنى تخلص وجرّب تاني.");
      return;
    }
    const epoch = identityEpochRef.current;
    const current = () => epoch === identityEpochRef.current;
    setCancelling(true);
    setError(null);
    setFeedback(null);
    try {
      const db = getDb();
      if (!db) throw new Error("Database unavailable");
      const { data, error: updateError } = await db
        .from("driver_subscriptions")
        .update({ status: "cancel_requested", refund_instapay: destination })
        .eq("id", target.id)
        .select("*")
        .single();
      if (updateError) throw updateError;
      const updated = data as DriverSubscription;
      if (updated.status !== "cancel_requested") {
        throw new Error("cancel not recorded");
      }
      if (!current()) return;
      void load();
      setCancelOpen(false);
      setCancelConfirm(null);
      setFeedback(
        "اتسجّل إلغاء الاشتراك. الإدارة هترجّع لك مبلغ الاسترداد يدويًا على إنستاباي اللي كتبته (فممكن ياخد وقت)، وهنأكد لك هنا أول ما الفلوس تتبعت.",
      );
    } catch {
      if (current()) {
        setError("مقدرناش نسجّل الإلغاء. اتأكد من النت أو سجّل دخول تاني وجرّب تاني.");
      }
    } finally {
      releaseAction(token);
      if (current()) setCancelling(false);
    }
  }

  if (loading) return <div role="status" aria-busy="true" aria-label="بنحمّل اشتراكك" className="fs-skel h-52 rounded-[20px]" />;

  if (loadFailed) {
    return (
      <section className="fs-card flex flex-col gap-2 rounded-[20px] p-4" aria-labelledby={headingId}>
        <h2 id={headingId} className="text-[20px] font-bold leading-[1.4] text-[var(--fs-text)]">اشتراك السائق</h2>
        <p role="alert" className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-danger)]">
          مقدرناش نحمّل حالة اشتراكك دلوقتي، فمش هنعرض لك خطوة دفع على
          حالة مش متأكدين منها. اتأكد من النت أو سجّل دخول تاني وجرّب تاني.
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void load();
          }}
          className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] shadow-[var(--fs-shadow-btn)] px-4 font-bold text-[var(--fs-on-brand)] transition active:scale-[0.985]"
        >
          جرّب تاني
        </button>
      </section>
    );
  }

  const current = coveringSubscription(rows);
  const future = futureActiveSubscription(rows);
  const pending =
    rows.find(
      (row) => row.status === "proof_submitted" || row.status === "awaiting_payment",
    ) ?? null;
  const cancels = rows.filter((row) => row.status === "cancel_requested");
  // A rejected row only drives the UI when nothing newer supersedes it
  // for the same coverage (pending proof / confirmed renewal win).
  const rejected =
    rows.find(
      (row) =>
        row.status === "rejected" &&
        !pending &&
        !(future && future.coverage_month === row.coverage_month),
    ) ?? null;
  // A rejected row is retryable as this month's payment unless it
  // pays for a future month. A rejected next-month renewal can
  // survive a cancel+refund of the current month (the cascade closes
  // confirmed and pending future rows, not rejected ones); targeting
  // it here would allocate the rejoin payment to next month (DB pins
  // coverage_month on update) and leave this month unpaid — once
  // this month is active, the renewal branch resurfaces it with its
  // month label. A past-month rejection is the opposite: proof
  // resubmit on the rejected row is allowed and admin confirm bumps
  // past coverage to the current month (guard 20261217130000), so
  // the original transfer can still activate this month. Hiding it
  // pitched a second 200 EGP transfer and stranded the first.
  const retryableRejected =
    rejected && !isFutureCoverage(rejected) ? rejected : null;
  const latest = rows[0] ?? null;
  const destination = DRIVER_SUBSCRIPTION.instapayDestination;
  const estimate = current ? refundEstimate(current) : null;
  const daysLeft = current ? daysRemainingInMonth(current) : null;
  const paidMonth = current
    ? current.coverage_month
      ? coverageMonthLabel(current)
      : current.expires_at
        ? monthFormatter.format(
            new Date(new Date(current.expires_at).getTime() - 1),
          )
        : null
    : null;
  // Combined refund if cancelling now: current month segment plus a
  // confirmed future renewal in full (the guard cascades both).
  const cancelTotal =
    (estimate?.amountEgp ?? 0) +
    (future ? DRIVER_SUBSCRIPTION.amountEgp : 0);
  const cancelTarget = current ?? future;
  // Renewal reminder state (issue #937): same rule the DB job uses
  // to send the inbox/push reminder, so the card warns before the
  // publishing block instead of only after it. Already-renewed and
  // cancel/refund rows return null inside the helper.
  const renewalDue = current ? renewalReminderDue(rows) : null;
  const expiredSubscription =
    !current && !future && subscriptionHasExpired(latest) ? latest : null;

  const statusLabel = current
    ? renewalDue
      ? "قرب يخلص"
      : "مفعّل"
    : cancels.length > 0
      ? "الإلغاء اتسجّل"
      : future
        ? "الشهر الجاي جاهز"
        : pending?.status === "proof_submitted"
          ? "قيد المراجعة"
          : pending
            ? "مستني الدفع"
            : rejected
              ? "مرفوض"
              : latest?.status === "cancelled"
                ? "اتلغى"
                : latest?.status === "expired" || latest?.status === "active"
                  ? "الشهر خلص"
                  : "لسه ما اتفعّلش";


  // Refund receipt confirm/dispute (issue #935): the driver stamps
  // exactly one outcome on his own sent refund; the DB guard sets
  // the server time and pins every money field. A dispute alerts
  // admin without reopening a silent second payment.
  async function handleRefundReceipt(
    row: DriverSubscription,
    received: boolean,
  ) {
    const token = acquireAction();
    if (!token) return;
    const epoch = identityEpochRef.current;
    const current = () => epoch === identityEpochRef.current;
    setRefundReceiptBusy(true);
    setError(null);
    try {
      const db = getDb();
      if (!db) throw new Error("Database unavailable");
      const now = new Date().toISOString();
      const { data, error: updateError } = await db
        .from("driver_subscriptions")
        .update(
          received
            ? { refund_received_at: now }
            : { refund_disputed_at: now },
        )
        .eq("id", row.id)
        .eq("user_id", userId)
        .eq("status", "cancelled")
        .is("refund_received_at", null)
        .is("refund_disputed_at", null)
        .select("id, refund_received_at, refund_disputed_at");
      if (!current()) return;
      const updated = ((data ?? []) as Array<Record<string, unknown>>)[0];
      if (updateError || !updated) {
        setError(
          "حالة الاسترداد اتغيّرت أو مقدرناش نسجّل ردك. حدّث الصفحة وشوف الحالة الحالية.",
        );
        void load();
        return;
      }
      toast.success(
        received
          ? "تمام، سجّلنا إن الاسترداد وصلك ✅"
          : "سجّلنا إن الاسترداد موصلكش، والإدارة هتراجع التحويل",
      );
      void load();
    } catch {
      if (current()) {
        setError("مقدرناش نسجّل ردك على الاسترداد. جرّب تاني.");
      }
    } finally {
      if (current()) setRefundReceiptBusy(false);
      releaseAction(token);
    }
  }

  async function viewRefundProof(row: DriverSubscription) {
    if (!row.refund_proof_s3_key) return;
    const epoch = identityEpochRef.current;
    if (viewingProofEpochRef.current === epoch) return;
    viewingProofEpochRef.current = epoch;
    const stale = () => epoch !== identityEpochRef.current;
    const win = window.open("", "_blank");
    if (win) win.opener = null;
    try {
      const url = await getVerificationDownloadUrl(row.refund_proof_s3_key);
      // Identity changed while fetching: never open the previous
      // driver's refund proof under the new account.
      if (stale()) {
        win?.close();
        return;
      }
      if (win) win.location.assign(url);
      else setError("المتصفح منع فتح نافذة جديدة. اسمح بالنوافذ المنبثقة وجرّب تاني.");
    } catch {
      if (win) win.close();
      if (!stale()) setError("مقدرناش نفتح إثبات تحويل الاسترداد.");
    } finally {
      if (viewingProofEpochRef.current === epoch) {
        viewingProofEpochRef.current = null;
      }
    }
  }

  const refundRow =
    rows.find(
      (row) =>
        row.status === "cancelled" &&
        row.refund_sent_at &&
        Number(row.refund_amount_egp ?? 0) > 0,
    ) ?? null;
  const refundPanel = refundRow ? (
    <div className="rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text)]">
      <p className="font-black">
        استرداد باقي الشهر: {formatMoney(Number(refundRow.refund_amount_egp ?? 0))}
      </p>
      <p className="mt-1 tabular-nums">
        اتبعت على إنستاباي يوم {formatDate(refundRow.refund_sent_at)}
        {refundRow.refund_reference ? (
          <>
            {" "}· رقم العملية{" "}
            <span dir="ltr" className="font-black">
              {refundRow.refund_reference}
            </span>
          </>
        ) : refundProofState(refundRow) === "legacy_no_proof" ? (
          " · الإرسال ده كان قبل تسجيل رقم العملية، فمفيش رقم متسجّل له"
        ) : null}
        .
      </p>
      {refundProofState(refundRow) === "received" ? (
        <p className="mt-2 font-bold text-[var(--fs-success-text)]">
          أكّدت استلام الاسترداد ✅
        </p>
      ) : refundProofState(refundRow) === "disputed" ? (
        <p className="mt-2 font-bold text-[var(--fs-amber-text)]">
          سجّلت إن الفلوس موصلتش، والإدارة بتراجع التحويل. لو اتبعت
          تاني هيظهر هنا برقم عملية أو إثبات جديد.
        </p>
      ) : (
        <>
          <p className="mt-2">وصلتك الفلوس على إنستاباي؟</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={refundReceiptBusy}
              onClick={() => void handleRefundReceipt(refundRow, true)}
              className="tap h-12 flex-1 rounded-xl bg-[image:var(--fs-brand-grad)] font-bold text-[var(--fs-on-brand)] disabled:opacity-60"
            >
              وصلني
            </button>
            <button
              type="button"
              disabled={refundReceiptBusy}
              onClick={() => void handleRefundReceipt(refundRow, false)}
              className="tap h-12 flex-1 rounded-xl border border-[var(--fs-border)] font-bold disabled:opacity-60"
            >
              موصلنيش
            </button>
          </div>
        </>
      )}
      {refundRow.refund_proof_s3_key ? (
        <button
          type="button"
          onClick={() => void viewRefundProof(refundRow)}
          className="tap mt-2 h-11 w-full rounded-xl border border-[var(--fs-border)] font-bold"
        >
          شوف إثبات تحويل الاسترداد
        </button>
      ) : null}
    </div>
  ) : null;

  // Copy the InstaPay destination via the shared chain (Clipboard
  // API + legacy fallback; bare clipboard silently did nothing in
  // in-app webviews on the only revenue flow), then select the
  // number with an honest manual-copy label. Never silent.
  const copyDestination = async (button: HTMLButtonElement) => {
    if (!destination) return;
    const show = (state: "copied" | "manual") => {
      setCopyState(state);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyState("idle"), 3000);
    };
    if (await copyTextToClipboard(destination)) {
      show("copied");
      return;
    }
    // fall through to manual selection
    const span = button.closest("[data-copy-box]")?.querySelector("span");
    const selection = window.getSelection();
    if (span && selection) {
      const range = document.createRange();
      range.selectNodeContents(span);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    show("manual");
  };

  // mode "alreadyPaid": proof already uploaded and under review —
  // re-upload only replaces proof_s3_key on the same row, so never
  // show the transfer step/destination here or the driver may send a
  // second, unrecorded 200 EGP. mode "rejected": keep the transfer
  // step (money may never have arrived) but warn against re-paying
  // when rejection was only about the photo.
  // Paid-days disclosure (Gemini 2026-12-17): the subscription
  // covers the calendar month, not 30 days from payment — exact
  // expiry + days received BEFORE the transfer step, amber from
  // day 20 of a current-month payment. Term model unchanged
  // (owner has not decided calendar vs rolling-30).
  const disclosureBox = (kind: "current" | "renewal" | "rejected") => {
    const { year, month, day } = cairoTodayParts();
    const target =
      kind === "renewal"
        ? { year: month === 12 ? year + 1 : year, month: month === 12 ? 1 : month + 1 }
        : { year, month };
    const daysInMonth = new Date(Date.UTC(target.year, target.month, 0)).getUTCDate();
    const days = kind === "renewal" ? daysInMonth : daysInMonth - day + 1;
    const date = dayMonthFormatter.format(
      new Date(Date.UTC(target.year, target.month - 1, daysInMonth, 12)),
    );
    const monthLabel = monthFormatter.format(
      new Date(Date.UTC(target.year, target.month - 1, 15)),
    ).split(" ")[0];
    const late = kind !== "renewal" && day >= 20;
    const text =
      kind === "renewal"
        ? `تجديد مبكر لشهر ${monthLabel}: اشتراكك هيغطي الشهر بالكامل (${receivedDaysText(days)}) من يوم ١ لحد نهاية يوم ${date}.`
        : kind === "rejected"
          ? late
            ? `تنبيه: إعادة الدفع دي بتغطي باقي شهر ${monthLabel} بس — يعني ${receivedDaysText(days)} (لحد نهاية يوم ${date})، مش ٣٠ يوم كاملين.`
            : `إعادة محاولة الدفع لشهر ${monthLabel}: الاشتراك هيغطي باقي الشهر (${receivedDaysText(days)}) وينتهي بنهاية يوم ${date}.`
          : late
            ? `تنبيه: الاشتراك بيغطي الشهر الحالي بس ومش ٣٠ يوم من تاريخ الدفع. لو دفعت النهاردة، الـ ٢٠٠ جنيه هتغطي ${receivedDaysText(days)} بس (لحد نهاية يوم ${date}).`
            : `الاشتراك الشهري بيغطي الشهر الميلادي الحالي بس. لو دفعت النهاردة، اشتراكك هيغطي ${receivedDaysText(days)} وينتهي بنهاية يوم ${date}.`;
    return (
      <p
        className={
          late
            ? "rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-3.5 text-sm font-bold leading-6 text-[var(--fs-amber-text)]"
            : "rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-3.5 text-sm font-semibold leading-6 text-[var(--fs-text-muted)]"
        }
      >
        {text}
      </p>
    );
  };

  const paySection = (
    heading: string,
    target: DriverSubscription | null,
    uploadLabel: string,
    mode: "pay" | "alreadyPaid" | "rejected" = "pay",
    disclosure: "current" | "renewal" | "rejected" | null = "current",
  ) => {
    // Fail closed on unknown eligibility: a failed eligibility read
    // must never leave transfer instructions open — the DB guard
    // refuses the proof after he already transferred (Gemini GO
    // 2026-12-17). alreadyPaid only replaces a proof photo, no new
    // transfer, so it stays available.
    if (mode !== "alreadyPaid" && eligibility === null) {
      return (
        <p className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm font-bold leading-6 text-[var(--fs-text)]">
          بنراجع أهليتك للتشغيل دلوقتي... استنى ثواني، وماتحوّلش أي
          فلوس لحد ما نتأكد إن حسابك وعربيتك جاهزين. لو فضلت الرسالة
          دي ظاهرة، حدّث الصفحة أو سجّل دخول تاني — وبرضه ماتحوّلش
          قبل ما خطوة الدفع تظهر هنا.
        </p>
      );
    }
    // Known ineligible (car back to pending/rejected after an edit,
    // student revoked) with a current/future row: the early blocked
    // return does not fire, but the DB guard refuses the proof after
    // he transfers — never pitch the transfer (Gemini GO-WITH-CHANGES
    // 2026-12-21). alreadyPaid moves no new money and stays, with a
    // warning below that the replace will not register yet.
    if (
      mode !== "alreadyPaid" &&
      eligibility !== null &&
      !driverPublishable(eligibility)
    ) {
      return (
        <p className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm font-bold leading-6 text-[var(--fs-text)]">
          ماتحوّلش أي فلوس دلوقتي — دفع الاشتراك أو تجديده بيفتح بعد
          توثيق حسابك كطالب وعربيتك، والتحويل قبل كده مش هيتسجّل.
          كمّل التوثيق الأول وبعدين ارجع هنا، ولو كنت حوّلت قبل كده
          احتفظ بالإيصال وارفعه بعد التوثيق من غير ما تحوّل تاني.
        </p>
      );
    }
    if (manageOnly && mode !== "alreadyPaid") return null;
    return (
    <>
      {mode !== "alreadyPaid" && disclosure ? disclosureBox(disclosure) : null}
      {mode === "rejected" ? (
        <p className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-3.5 text-sm font-bold leading-6 text-[var(--fs-danger)]">
          لو بعتّ الفلوس فعلاً قبل كده والرفض كان بسبب وضوح الإثبات أو
          البيانات، ما تحوّلش تاني — ارفع إثبات أوضح لنفس التحويل. حوّل بس
          لو الفلوس موصلتش.
        </p>
      ) : null}
      {mode === "alreadyPaid" ? (
        <div className="rounded-[20px] bg-[var(--fs-surface-2)] p-3.5 text-sm leading-6 text-[var(--fs-text)]">
          <p className="text-[15px] font-bold leading-6">{heading}</p>
          <p className="text-[12.5px] font-semibold text-[var(--fs-text-muted)]">
            ما تحوّلش تاني؛ إحنا بنراجع نفس التحويل اللي بعتّه، والصورة
            الجديدة هتحل محل القديمة.
            {manageOnly
              ? " مراجعة الإثبات مش هتفك إيقاف أو رفض حسابك لوحدها."
              : ""}
            {eligibility !== null && !driverPublishable(eligibility)
              ? " تنبيه: تبديل صورة الإثبات مش هيتسجّل غير بعد توثيق حسابك كطالب وعربيتك — كمّل التوثيق الأول."
              : ""}
          </p>
        </div>
      ) : destination ? (
        <div className="rounded-[20px] bg-[var(--fs-surface-2)] p-3.5 text-sm leading-6 text-[var(--fs-text)]">
          <p className="text-[15px] font-bold leading-6">
            ١ · {heading} ٢٠٠ جنيه إنستاباي على
            الرقم ده
          </p>
          <div data-copy-box className="mt-2.5 flex items-center justify-between gap-3 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-3.5 py-2.5">
            <span dir="ltr" className="fs-copy-num select-all font-mono text-lg font-bold text-[var(--fs-text)]">
              {destination}
            </span>
            <button
              type="button"
              aria-live="polite"
              onClick={(event) => {
                void copyDestination(event.currentTarget);
              }}
              className="tap flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 py-2 text-sm font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
            >
              {copyState === "copied" ? (
                <Check className="h-4 w-4 text-[var(--fs-teal)]" strokeWidth={2.6} />
              ) : (
                <Copy className="h-4 w-4" strokeWidth={2.4} />
              )}
              {copyState === "copied" ? "اتنسخ!" : copyState === "manual" ? "انسخه يدويًا" : "انسخ الرقم"}
            </button>
          </div>
          <p className="mt-3 border-t border-[var(--fs-border-subtle)] pt-2.5 text-[15px] font-bold">
            ٢ · ارفع إثبات التحويل (صورة أو PDF)
          </p>
          <p className="text-[12.5px] font-semibold text-[var(--fs-text-muted)]">التفعيل بعد تأكيد الإدارة.</p>
        </div>
      ) : (
        <p className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text)]">
          رقم إنستاباي مش ظاهر دلوقتي، فماتحوّلش أي فلوس لحد ما يظهر هنا. حدّث الصفحة وجرّب تاني.
        </p>
      )}
      <input
        id="driver-subscription-proof"
        type="file"
        accept={DOCUMENT_ACCEPT}
        disabled={uploading || cancelling}
        onChange={(event) => void handleProofSelected(event, target)}
        className="peer sr-only"
      />
      <label
        htmlFor="driver-subscription-proof"
        className={`tap fs-doc-drop flex min-h-[60px] w-full flex-col items-center justify-center gap-1 rounded-[20px] px-4 py-2.5 text-sm font-bold text-[var(--fs-brand-text)] peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--fs-brand-text)] active:scale-[0.985] ${
          uploading || cancelling
            ? "pointer-events-none cursor-not-allowed opacity-50"
            : "cursor-pointer"
        }`}
      >
        <Upload className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        {uploading ? (uploadStage === "compressing" ? "بنضغط الصورة..." : "بنرفع إثبات الدفع...") : uploadLabel}
        <span className="text-[12px] font-semibold text-[var(--fs-text-muted)]">
          صورة JPG أو PNG أو WebP أو HEIC، أو PDF — لحد ١٠ ميجا
        </span>
        <span className="flex items-center gap-1 text-[12px] font-semibold text-[var(--fs-text-muted)]">
          <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2.4} />
          الإثبات مش بيظهر لحد غيرك والإدارة
        </span>
      </label>
    </>
    );
  };

  const cancelSection = cancelTarget ? (
    cancelOpen ? (
      <div className="flex flex-col gap-3 rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4">
        <p className="text-[16px] font-bold text-[var(--fs-amber-text)]">تلغي الاشتراك دلوقتي؟</p>
        <p className="text-sm leading-6 text-[var(--fs-amber-text)]">
          {current && estimate
            ? `${remainingDaysText(estimate.daysRemaining)} من الشهر`
            : `اشتراك شهر ${coverageMonthLabel(future)} لسه ما بدأش`}
          {future && current
            ? `، وشهر ${coverageMonthLabel(future)} مدفوع كمان`
            : ""}
          ، فالاسترداد المتوقع{" "}
          <span className="font-black">{formatMoney(cancelTotal)}</span>{" "}
          على إنستاباي.
          {current && estimate
            ? ` حسبة الشهر الحالي: ٢٠٠ جنيه × ${receivedDaysText(estimate.daysRemaining)} باقية ÷ ${moneyFormatter.format(estimate.daysInMonth)} يوم في الشهر، والنهاردة محسوب ضمن الأيام الباقية.`
            : ""}
          {future
            ? ` وشهر ${coverageMonthLabel(future)} هيرجع كامل (٢٠٠ جنيه) لأنه لسه ما بدأش.`
            : ""}
          {pending?.status === "proof_submitted" && isFutureCoverage(pending)
            ? " إثبات تجديد الشهر الجاي اللي لسه بيتراجع هيتقفل، والإدارة هتراجع وصول فلوسه قبل ما تقفل الاسترداد."
            : ""}{" "}
          بعد تأكيد الإلغاء مش هتقدر تنزّل رحلات جديدة، وأي رحلة شغالة
          دلوقتي ومحادثتها هيكملوا عادي عشان الركاب ما يتسابوش في النص.
        </p>
        {cancelConfirm && cancelConfirm.targetId === cancelTarget.id ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--fs-amber-border)] bg-[var(--fs-surface-2)] p-4">
            <p className="text-sm font-bold leading-6 text-[var(--fs-text)]">
              الاسترداد المتوقع{" "}
              <span className="font-black">{formatMoney(cancelTotal)}</span>{" "}
              هيروح على إنستاباي ده بالظبط:
            </p>
            <p
              dir="ltr"
              className="break-all text-center text-lg font-black tabular-nums text-[var(--fs-text)]"
            >
              {cancelConfirm.destination}
            </p>
            <p className="text-sm leading-6 text-[var(--fs-text-muted)]">
              راجع الرقم أو الحساب حرف حرف قبل ما تأكد — لو فيه غلطة
              الفلوس هتروح لحد تاني. الرجوع للتعديل مش بيكتب أي حاجة.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={cancelling || uploading}
                onClick={() => void handleCancel(cancelTarget, cancelConfirm)}
                className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] px-4 font-bold text-[var(--fs-danger)] transition active:scale-[0.985] disabled:opacity-50"
              >
                {cancelling ? "بنسجّل الإلغاء..." : "أيوه، ده صح — أكّد الإلغاء"}
              </button>
              <button
                type="button"
                disabled={cancelling || uploading}
                onClick={() => setCancelConfirm(null)}
                className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl bg-[var(--fs-surface-2)] px-4 font-bold text-[var(--fs-text)] transition active:scale-[0.985] disabled:opacity-50"
              >
                لأ، هراجع الرقم
              </button>
            </div>
          </div>
        ) : (
          <>
            <label className="flex flex-col gap-2 text-sm font-bold text-[var(--fs-amber-text)]">
              رقم موبايل مصري أو حساب إنستاباي (name@instapay) اللي نرجّع
              لك عليه
              <input
                type="text"
                dir="ltr"
                value={refundInstapay}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(event) => {
                  // Cap by code points (DB char_length <= 120),
                  // not maxLength's UTF-16 units. IME composition
                  // left alone; capped on composition end below.
                  setRefundInstapay(
                    (event.nativeEvent as InputEvent).isComposing
                      ? event.target.value
                      : capCodePoints(event.target.value, 120),
                  );
                  setCancelConfirm(null);
                  setError(null);
                }}
                onCompositionEnd={(event) =>
                  setRefundInstapay(
                    capCodePoints(event.currentTarget.value, 120),
                  )
                }
                placeholder="01xxxxxxxxx"
                className="h-12 rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-3 text-left text-sm tabular-nums text-[var(--fs-text)]"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={cancelling || uploading}
                onClick={() => requestCancelConfirm(cancelTarget)}
                className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] px-4 font-bold text-[var(--fs-danger)] transition active:scale-[0.985] disabled:opacity-50"
              >
                راجع رقم الاسترداد وأكّد
              </button>
              <button
                type="button"
                disabled={cancelling || uploading}
                onClick={() => {
                  setCancelOpen(false);
                  setCancelConfirm(null);
                }}
                className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl bg-[var(--fs-surface-2)] px-4 font-bold text-[var(--fs-text)] transition active:scale-[0.985] disabled:opacity-50"
              >
                لأ، خلّي الاشتراك شغال
              </button>
            </div>
          </>
        )}
      </div>
    ) : (
      <button
        type="button"
        disabled={uploading}
        onClick={() => setCancelOpen(true)}
        className="tap flex h-12 w-full items-center justify-center rounded-2xl bg-[var(--fs-surface-2)] px-4 text-sm font-bold text-[var(--fs-text-muted)] transition active:scale-[0.985] disabled:opacity-50"
      >
        {future && !current
          ? "إلغاء اشتراك الشهر الجاي واسترداده كامل"
          : "إلغاء الاشتراك واسترداد باقي الشهر"}
      </button>
    )
  ) : null;

  // Publishability gate (Gemini 2026-12-17): verified docs with no
  // verified car/student must not be sold a month he cannot use.
  // Blocked state replaces the pay prompt; a legacy paid driver
  // keeps cancel/manage and gets an amber banner instead (Q3).
  const publishable = driverPublishable(eligibility);
  const blockedCopy = !eligibility
    ? null
    : !eligibility.studentVerified
      ? {
          pill: "توثيق الطالب مطلوب",
          title: "لازم توثّق حسابك كطالب الأول",
          body: "تفعيل اشتراك السواق ونشر المشاوير متاحين لطلبة جامعة هليوبوليس الموثّقين بس. كمّل توثيق حسابك كطالب الأول.",
          cta: "توثيق حساب الطالب",
          href: "/profile",
          banner:
            "اشتراكك شغال، بس مش هتقدر تنزل مشاوير غير لما توثّق حسابك كطالب.",
          bannerLink: "وثّق دلوقتي",
        }
      : eligibility.vehicleStatus === null
        ? {
            pill: "مطلوب إضافة عربية",
            title: "ضيف عربيتك الأول قبل الاشتراك",
            body: "بياناتك كسواق اتوثّقت، بس لسه مفيش عربية متسجلة على حسابك. ضيف بيانات العربية واستنى توثيقها عشان تقدر تدفع الاشتراك وتنزل مشاوير.",
            cta: "إضافة عربية دلوقتي",
            href: "/driver/vehicles",
            banner:
              "اشتراكك شغال وبيعدّ، بس مش هتقدر تنزل مشاوير غير لما عربيتك تتوثّق.",
            bannerLink: "روح لصفحة العربيات",
          }
        : eligibility.vehicleStatus === "rejected"
          ? {
              pill: "العربية مرفوضة",
              title: "بيانات عربيتك محتاجة تعديل",
              body: "توثيق عربيتك اترفض. ادخل راجع سبب الرفض وعدّل البيانات أو الصور، وبعد التوثيق هيتفتحلك الاشتراك.",
              cta: "تعديل بيانات العربية",
              href: "/driver/vehicles",
              banner:
                "اشتراكك شغال وبيعدّ، بس مش هتقدر تنزل مشاوير غير لما عربيتك تتوثّق.",
              bannerLink: "روح لصفحة العربيات",
            }
          : {
              pill: "عربيتك قيد المراجعة",
              title: "مستنيين توثيق عربيتك",
              body: "مراجعة بيانات عربيتك شغالة دلوقتي. أول ما تتوثّق هيتفتحلك دفع الاشتراك، وبعد تأكيد الدفع تقدر تنزل مشاوير، عشان متدفعش أيام على الفاضي.",
              cta: "متابعة حالة العربية",
              href: "/driver/vehicles",
              banner:
                "اشتراكك شغال وبيعدّ، بس مش هتقدر تنزل مشاوير غير لما عربيتك تتوثّق.",
              bannerLink: "روح لصفحة العربيات",
            };
  if (manageOnly && rows.length === 0 && !loading && !loadFailed) {
    return (
      <section className="fs-card flex flex-col gap-2.5 rounded-[20px] p-4 pb-6" aria-labelledby={headingId}>
        <h2 id={headingId} className="text-[20px] font-bold leading-[1.4] text-[var(--fs-text)]">
          مفيش اشتراكات مسجلة على حسابك
        </h2>
        <p className="text-sm leading-6 text-[var(--fs-text-muted)]">
          حسابك دلوقتي في حالة إيقاف أو رفض، ومفيش عليه أي اشتراكات
          نشطة أو سابقة. لو حولت فلوس بالغلط أو محتاج توضيح، احتفظ
          بإيصال التحويل وتواصل معانا.
        </p>
        <Link
          href="/safety"
          className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
        >
          روح لصفحة الأمان
        </Link>
      </section>
    );
  }
  if (
    !manageOnly &&
    !publishable &&
    blockedCopy &&
    !current &&
    !future &&
    pending?.status !== "proof_submitted" &&
    cancels.length === 0
  ) {
    return (
      <section className="fs-card flex flex-col gap-2.5 rounded-[20px] p-4 pb-6" aria-labelledby={headingId}>
        <span className="fs-pill w-fit border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] text-[var(--fs-amber-text)]">
          {blockedCopy.pill}
        </span>
        <h2 id={headingId} className="text-[20px] font-bold leading-[1.4] text-[var(--fs-text)]">
          {blockedCopy.title}
        </h2>
        <p className="text-sm leading-6 text-[var(--fs-text-muted)]">
          {blockedCopy.body}
        </p>
        {rejected ? (
          <p className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-3.5 text-sm font-bold leading-6 text-[var(--fs-danger)]">
            إثبات دفع سابق ما اتقبلش
            {rejected.rejection_reason ? `: ${rejected.rejection_reason}` : "."}{" "}
            بعد ما تكمّل التوثيق هتقدر ترفع إثبات أوضح من هنا — وما
            تحوّلش تاني غير لو الفلوس موصلتش فعلاً.
          </p>
        ) : null}
        <Link
          href={blockedCopy.href}
          className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
        >
          {blockedCopy.cta}
        </Link>
      </section>
    );
  }

  return (
    <section className="fs-card flex flex-col gap-2.5 rounded-[20px] p-4 pb-6" aria-label="اشتراك السائق الشهري">
      {!isBackendConfigured() ? (
        <p className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-3.5 text-sm font-bold leading-6 text-[var(--fs-amber-text)]">
          معاينة تجريبية: الاشتراك اللي تحت ده بيانات وهمية للعرض، مش
          اشتراكك الحقيقي — ماتحوّلش فلوس ولا ترفع إثبات من هنا.
        </p>
      ) : null}
      {manageOnly ? (
        <p className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-3.5 text-sm font-bold leading-6 text-[var(--fs-amber-text)]">
          {driverStatus === "suspended"
            ? "حسابك كسوّاق موقوف حالياً. تقدر تراجع اشتراكك أو تلغيه وتطلب استرجاع باقي الشهر، ولو محتاج مساعدة تواصل معانا من "
            : "طلبك كسوّاق مرفوض حالياً. لسه تقدر تتابع اشتراكك أو تلغيه وتطلب استرجاع المبلغ، ولو في استفسار تواصل معانا من "}
          <Link href="/safety" className="tap font-black underline underline-offset-[3px]">
            صفحة الأمان
          </Link>
          .
        </p>
      ) : !publishable && blockedCopy ? (
        <p className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-3.5 text-sm font-bold leading-6 text-[var(--fs-amber-text)]">
          {blockedCopy.banner}{" "}
          <Link
            href={blockedCopy.href}
            className="tap font-black underline underline-offset-[3px]"
          >
            {blockedCopy.bannerLink}
          </Link>
        </p>
      ) : null}
      <div className="px-1 pt-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-[var(--fs-text-muted)]">
              اشتراك السائق الشهري
              <span className="inline-flex shrink-0 items-center rounded-full border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-2.5 py-1 text-[12px] font-black leading-none text-[var(--fs-success-text)]">٠٪ عمولة</span>
            </p>
            <p className="mt-1 flex items-baseline gap-1.5 leading-none tabular-nums">
              <span className="text-[32px] font-bold leading-none tabular-nums">٢٠٠</span>
              <span className="text-sm font-medium leading-none text-[var(--fs-text-muted)]">جنيه / الشهر الميلادي</span>
            </p>
            {/* Active driver: no repeated pitch (Gemini round 8) — the
                status card below carries the one selling line. */}
            {!manageOnly && !current && !future && cancels.length === 0 ? (
              <p className="mt-2 text-sm leading-6 text-[var(--fs-text-muted)]">
                ٢٠٠ جنيه للشهر الميلادي (مش ٣٠ يوم من الدفع)، وبعد تأكيد الإدارة وتفعيل الاشتراك تنشر رحلات بعربيتك. ١٠٠٪ ليك —
                من غير أي نسبة، والأجرة كاش من الركاب.
              </p>
            ) : null}
          </div>
          <span className={`fs-pill shrink-0 ${renewalDue ? "border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] text-[var(--fs-amber-text)]" : current ? "border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] text-[var(--fs-success-text)]" : "bg-[var(--fs-surface-2)] text-[var(--fs-text-muted)]"}`}>
            {statusLabel}
          </span>
        </div>
        <p className="mt-3 flex w-full items-start gap-2 rounded-xl border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-3 py-2 text-[12px] font-bold leading-5 text-[var(--fs-success-text)]">
          <ShieldCheck className="mt-0.5 h-[18px] w-[18px] shrink-0" strokeWidth={2.2} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            ضمان الاسترداد: بعد التفعيل تقدر تلغي في أي وقت من الصفحة دي، ويرجع لك يدويًا (فممكن ياخد وقت) على رقم إنستاباي اللي تكتبه باقي الشهر تناسبيًا (٢٠٠ × الأيام الباقية بما فيها يوم الإلغاء ÷ أيام الشهر)، والشهر الجاي المدفوع مقدمًا بيرجع كامل. الاشتراك من جديد بيفتح بعد ما الاسترداد يخلص.
          </span>
        </p>
      </div>

      {refundPanel}
      {!manageOnly && !current && !future && cancels.length === 0 ? (
        <ul className="space-y-1.5 px-1 text-sm leading-6 text-[var(--fs-text-muted)]">
          <li>✓ ١٠٠٪ ليك — من غير أي نسبة، الأجرة كاش كاملة</li>
          <li>✓ بعد التفعيل، انشر رحلات بعربيتك وقت ما تكون طالع من الجامعة</li>
          <li>✓ إلغاء بعد التفعيل في أي وقت واسترداد باقي الشهر تناسبيًا</li>
        </ul>
      ) : null}

      {current ? (
        <>
          <div className="flex flex-col gap-1.5 rounded-[20px] bg-[var(--fs-surface-2)] p-3 text-sm leading-6 text-[var(--fs-text)]">
            {daysLeft !== null ? (
              <div aria-hidden="true" className="mb-1">
                <div className="h-2 overflow-hidden rounded-full bg-[var(--fs-border)]">
                  <div
                    className="h-full rounded-full bg-[image:var(--fs-brand-grad)] shadow-[var(--fs-shadow-btn)] transition-[width] duration-500"
                    style={{
                      width: `${Math.max(4, Math.min(100, (daysLeft / (estimate?.daysInMonth ?? 30)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
            {/* Gemini Hydrogen round 1: end date and days remaining in
                ONE line, both derived from the same expires_at
                (Africa/Cairo) so they can never look contradictory. */}
            <p className="whitespace-nowrap text-[15px] font-bold tabular-nums">
              اشتراك {paidMonth} شغال
              {daysLeft !== null ? ` • ${remainingDaysText(daysLeft)}` : ""}
            </p>
            <p>
              {current.expires_at
                ? `لحد ${formatDayMonth(current.expires_at, true)} • `
                : ""}
              {manageOnly
                ? "بس حسابك كسوّاق موقوف أو مرفوض، فمش هتقدر تنزّل رحلات جديدة لحد ما الحالة تتغيّر."
                : !publishable
                  ? "بس تنزيل رحلات جديدة محتاج كمان توثيقك كطالب وعربية موثّقة."
                  : "رحلاتك المنشورة بتظهر في البحث للطلبة الموثّقين."}
            </p>
          </div>

          {renewalDue && !manageOnly && eligibility !== null && publishable ? (
            <p
              role="status"
              className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-amber-text)]"
            >
              {renewalDue.event === "expiry_day"
                ? "النهاردة آخر يوم في اشتراكك. جدّد دلوقتي بـ٢٠٠ جنيه إنستاباي وارفع الإيصال تحت، عشان نشر الرحلات ما يقفش من بكرة — مفيش تجديد تلقائي ولا عمولة."
                : `اشتراكك قرب يخلص — ${remainingDaysText(renewalDue.daysRemaining)}. تجديد الشهر الجاي مفتوح تحت: ٢٠٠ جنيه إنستاباي وارفع الإيصال، ومفيش تجديد تلقائي ولا عمولة.`}
            </p>
          ) : null}

          {future ? (
            <p className="rounded-[20px] border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-success-text)]">
              شهر {coverageMonthLabel(future)} مدفوع ومتأكد ✅ هيشتغل لوحده
              من أول الشهر، ومش هتقف ولا يوم.
            </p>
          ) : pending && isFutureCoverage(pending) ? (
            pending.status === "proof_submitted" ? (
              <>
                <p className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text)]">
                  إثبات تجديد شهر {coverageMonthLabel(pending)} وصل وبيتراجع يدويًا.
                  أول ما يتأكد هيبقى اشتراك الشهر الجاي جاهز من أول الشهر.
                </p>
                {paySection(
                  "الصورة مش واضحة؟ ارفع صورة أوضح لنفس التحويل",
                  pending,
                  "ارفع صورة أوضح لنفس التحويل",
                  "alreadyPaid",
                )}
              </>
            ) : (
              paySection(
                "حوّل تجديد الشهر الجاي",
                pending,
                "ارفع صورة تحويل التجديد",
                "pay",
                "renewal",
              )
            )
          ) : rejected && isFutureCoverage(rejected) ? (
            <>
              <p className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-danger)]">
                تجديد شهر {coverageMonthLabel(rejected)} ما اتقبلش
                {rejected.rejection_reason ? `: ${rejected.rejection_reason}` : "."}{" "}
                لو التحويل وصل فعلاً ارفع إثبات أوضح لنفس التحويل وهنراجعه تاني، وما تحوّلش تاني غير لو الفلوس موصلتش.
              </p>
              {paySection("حوّل تجديد الشهر الجاي", rejected, "ارفع صورة تحويل جديدة", "rejected", "renewal")}
            </>
          ) : renewalWindowOpen(current) ? (
            <>
              {paySection("حوّل تجديد الشهر الجاي", null, "ارفع صورة تحويل التجديد", "pay", "renewal")}
            </>
          ) : (
            <p className="px-1 text-sm leading-6 text-[var(--fs-text-muted)]">
              {manageOnly
                ? "التجديد مقفول طول ما حسابك كسوّاق موقوف أو مرفوض."
                : "التجديد للشهر الجاي بيفتح في آخر ١٠ أيام من الشهر، وخطوة الدفع هتظهر هنا وقتها — مفيش تجديد تلقائي."}
            </p>
          )}

          {/* Gemini Hydrogen round 1: an active driver gets the
              publish action as the primary CTA; cancel stays a quiet
              secondary below it. */}
          {manageOnly ? null : (
            <Link
              href={!publishable && blockedCopy ? blockedCopy.href : "/commute/new?mode=drive"}
              className="tap flex h-12 w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              {!publishable && blockedCopy ? blockedCopy.cta : "انشر رحلة بعربيتك دلوقتي ←"}
            </Link>
          )}
          {cancelSection}
        </>
      ) : cancels.length > 0 ? (
        <div className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text)]">
          <p>
            الإلغاء اتسجّل. هنرجّع لك{" "}
            <span className="font-black tabular-nums text-[var(--fs-brand-text)]">
              {formatMoney(
                cancels.reduce(
                  (sum, row) => sum + Number(row.refund_amount_egp ?? 0),
                  0,
                ),
              )}
            </span>{" "}
            على إنستاباي{" "}
            <span dir="ltr" className="font-bold tabular-nums">
              {cancels[0].refund_instapay}
            </span>
            . الاسترداد يدوي فممكن ياخد وقت، وأول ما الفلوس تتبعت هنأكد لك هنا.
          </p>
          {cancels.some(
            (row) => Number(row.refund_amount_egp ?? 0) === 0 && row.proof_s3_key,
          ) ? (
            <p className="mt-2">
              وإثبات تجديد الشهر الجاي اللي كان بيتراجع اتقفل مع الإلغاء —
              الإدارة هتراجع وصول فلوسه، ولو وصلت هترجع لك مع الاسترداد.
            </p>
          ) : null}
          <p className="mt-2">
            أي رحلة شغالة ومحادثتها هيكملوا عادي، بس مش هتقدر تنزّل رحلات
            جديدة. لو حبيت ترجع، الاشتراك من جديد بيفتح بعد ما الاسترداد
            يخلص.
          </p>
          {refundEditOpen ? (
            refundEditConfirm &&
            refundEditConfirm.targetId === cancels[0].id ? (
              <div className="mt-3 space-y-2 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-1)] p-4">
                <p className="text-sm font-bold leading-6">
                  الاسترداد{" "}
                  <span className="font-black">
                    {formatMoney(
                      cancels.reduce(
                        (sum, row) =>
                          sum + Number(row.refund_amount_egp ?? 0),
                        0,
                      ),
                    )}
                  </span>{" "}
                  هيروح على إنستاباي ده بالظبط:
                </p>
                <p
                  dir="ltr"
                  className="break-all text-center text-lg font-black tabular-nums"
                >
                  {refundEditConfirm.destination}
                </p>
                <p className="text-sm leading-6 text-[var(--fs-text-muted)]">
                  راجع الرقم أو الحساب حرف حرف قبل ما تأكد — لو فيه غلطة
                  الفلوس هتروح لحد تاني. الرجوع للتعديل مش بيكتب أي حاجة.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={savingRefundEdit}
                    onClick={() => void handleRefundEdit(cancels[0], refundEditConfirm)}
                    className="tap h-11 flex-1 rounded-xl bg-[image:var(--fs-brand-grad)] font-bold text-[var(--fs-on-brand)] disabled:opacity-60"
                  >
                    {savingRefundEdit ? "بنحفظ…" : "أيوه، ده صح — احفظ"}
                  </button>
                  <button
                    type="button"
                    disabled={savingRefundEdit}
                    onClick={() => setRefundEditConfirm(null)}
                    className="tap h-11 rounded-xl border border-[var(--fs-border)] px-4 font-bold disabled:opacity-60"
                  >
                    لأ، هراجع الرقم
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                <label className="block text-sm font-bold" htmlFor="refund-edit-instapay">
                  اكتب رقم موبايل مصري أو حساب إنستاباي (name@instapay)
                  الصح قبل ما يتنفّذ الاسترداد.
                </label>
                <input
                  id="refund-edit-instapay"
                  dir="ltr"
                  value={refundEditValue}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(event) => {
                    // Cap by code points (DB char_length <= 120),
                    // not maxLength's UTF-16 units. IME composition
                    // left alone; capped on composition end below.
                    setRefundEditValue(
                      (event.nativeEvent as InputEvent).isComposing
                        ? event.target.value
                        : capCodePoints(event.target.value, 120),
                    );
                    setRefundEditConfirm(null);
                    setError(null);
                  }}
                  onCompositionEnd={(event) =>
                    setRefundEditValue(
                      capCodePoints(event.currentTarget.value, 120),
                    )
                  }
                  className="h-12 w-full rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-1)] px-3 text-left font-bold tabular-nums"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={savingRefundEdit}
                    onClick={() => requestRefundEditConfirm(cancels[0])}
                    className="tap h-11 flex-1 rounded-xl bg-[image:var(--fs-brand-grad)] font-bold text-[var(--fs-on-brand)] disabled:opacity-60"
                  >
                    راجع الرقم قبل الحفظ
                  </button>
                  <button
                    type="button"
                    disabled={savingRefundEdit}
                    onClick={() => {
                      setRefundEditOpen(false);
                      setRefundEditConfirm(null);
                    }}
                    className="tap h-11 rounded-xl border border-[var(--fs-border)] px-4 font-bold disabled:opacity-60"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={() => {
                setRefundEditValue(cancels[0].refund_instapay ?? "");
                setRefundEditConfirm(null);
                setRefundEditOpen(true);
              }}
              className="tap mt-3 h-11 rounded-xl border border-[var(--fs-border)] px-4 font-bold"
            >
              تعديل رقم إنستا باي
            </button>
          )}
        </div>
      ) : future ? (
        <>
          <p className="rounded-[20px] border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-success-text)]">
            اشتراك شهر {coverageMonthLabel(future)} مدفوع ومتأكد ✅ هيبدأ
            يوم {formatCairoDate(future.starts_at)} وهيشتغل لوحده من أول الشهر، وتنزيل الرحلات محتاج كمان توثيقك كطالب وعربية موثّقة.
          </p>
          {pending && !isFutureCoverage(pending) ? (
            pending.status === "proof_submitted" ? (
              <>
                <p className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text)]">
                  إثبات دفع الشهر الحالي وصل وبيتراجع. أول ما يتأكد الاشتراك
                  هيتفعّل، وتنزيل الرحلات محتاج كمان توثيقك كطالب وعربية موثّقة.
                </p>
                {paySection(
                  "الصورة مش واضحة؟ ارفع صورة أوضح لنفس التحويل",
                  pending,
                  "ارفع صورة أوضح لنفس التحويل",
                  "alreadyPaid",
                )}
              </>
            ) : (
              paySection(
                "حوّل اشتراك الشهر الحالي",
                pending,
                "ارفع صورة تحويل إنستاباي",
              )
            )
          ) : retryableRejected ? (
            <>
              <p className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-danger)]">
                {isCurrentCoverage(retryableRejected)
                  ? "إثبات دفع الشهر الحالي ما اتقبلش"
                  : "إثبات دفع سابق ما اتقبلش"}
                {retryableRejected.rejection_reason
                  ? `: ${retryableRejected.rejection_reason}`
                  : "."}
              </p>
              {paySection("حوّل اشتراك الشهر الحالي", retryableRejected, "ارفع صورة تحويل جديدة", "rejected", "rejected")}
            </>
          ) : (
            <>
              {manageOnly ? null : (
                <p className="px-1 text-sm leading-6 text-[var(--fs-text-muted)]">
                  {eligibility !== null && publishable
                    ? "الشهر الحالي لسه مش مدفوع، فمش هتقدر تنزّل رحلات لحد ما يبدأ الشهر الجاي — أو ادفع الشهر الحالي دلوقتي، وبعد ما الإدارة تأكد الاستلام وتفعّله تقدر تنزّل رحلات."
                    : "الشهر الحالي لسه مش مدفوع، فمش هتقدر تنزّل رحلات لحد ما يبدأ الشهر الجاي."}
                </p>
              )}
              {paySection("حوّل اشتراك الشهر الحالي", null, "ارفع صورة تحويل إنستاباي")}
            </>
          )}
          {cancelSection}
        </>
      ) : (
        <>
          {expiredSubscription && !manageOnly && eligibility !== null && publishable ? (
            <p
              role="status"
              className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-amber-text)]"
            >
              اشتراكك خلص، فمش هتقدر تنشر رحلات جديدة دلوقتي. جدّد
              بـ٢٠٠ جنيه إنستاباي وارفع الإيصال تحت، وأول ما الإدارة
              تأكد الاستلام هيرجع النشر يشتغل — مفيش تجديد تلقائي ولا
              عمولة، والأجرة كلها ليك كاش.
            </p>
          ) : null}
          {latest?.status === "cancelled" ? (
            <p className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text)]">
              اشتراكك اتلغى
              {latest.refund_sent_at && !refundRow
                ? ` وباقي الشهر (${formatMoney(Number(latest.refund_amount_egp ?? 0))}) اتبعت لك على إنستاباي يوم ${formatDate(latest.refund_sent_at)}`
                : ""}
              {manageOnly
                ? "."
                : ". لو حبيت ترجع تنزّل رحلات، ادفع اشتراك الشهر وارفع إثبات التحويل هنا، والتفعيل بيتم بعد تأكيد الإدارة."}
            </p>
          ) : null}
          {retryableRejected && retryableRejected.rejection_reason ? (
            <p className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold text-[var(--fs-danger)]">
              سبب الرفض: {retryableRejected.rejection_reason}
            </p>
          ) : rejected && isFutureCoverage(rejected) ? (
            <p className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold leading-6 text-[var(--fs-danger)]">
              تجديد شهر {coverageMonthLabel(rejected)} اترفض
              {rejected.rejection_reason ? `: ${rejected.rejection_reason}` : "."}{" "}
              ادفع اشتراك الشهر ده الأول، وبعد ما يتفعّل هتقدر ترجع تجدّد
              للشهر الجاي من هنا.
            </p>
          ) : null}
          {pending?.status === "proof_submitted" ? (
            <>
              <p className="rounded-[20px] bg-[var(--fs-surface-2)] p-4 text-sm leading-6 text-[var(--fs-text)]">
                إثبات الدفع وصل وبيتراجع. التفعيل يدوي، فممكن ياخد شوية وقت، وهيوصلك إشعار داخل التطبيق أول ما يتأكد —
                وساعتها الاشتراك هيتفعّل، وتنزيل الرحلات محتاج كمان توثيقك كطالب وعربية موثّقة.
              </p>
              {paySection(
                "الصورة مش واضحة؟ ارفع صورة أوضح لنفس التحويل",
                pending,
                "ارفع صورة أوضح لنفس التحويل",
                "alreadyPaid",
              )}
            </>
          ) : pending ? (
            paySection(
              "حوّل اشتراك الشهر",
              pending,
              "ارفع صورة تحويل إنستاباي",
            )
          ) : (
            paySection(
              "حوّل اشتراك الشهر",
              retryableRejected,
              retryableRejected
                ? "ارفع صورة تحويل جديدة"
                : "ارفع صورة تحويل إنستاباي",
              retryableRejected ? "rejected" : "pay",
              retryableRejected ? "rejected" : "current",
            )
          )}
        </>
      )}

      {error ? (
        <p role="alert" className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold text-[var(--fs-danger)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-[20px] border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] p-4 text-sm font-bold text-[var(--fs-success-text)]">
          {feedback}
        </p>
      ) : null}
    </section>
  );
}

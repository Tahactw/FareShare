"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getDb } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { getVerificationDownloadUrl } from "@/lib/upload";
import {
  isFutureCoverage,
  type DriverSubscription,
} from "@/lib/driver-subscription";
import { BadgeCheck, Check, Eye, Wallet, X } from "lucide-react";

type SubscriptionRow = DriverSubscription & { driverName: string };

const dateFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeStyle: "short",
});
const monthFormatter = new Intl.DateTimeFormat("ar-EG", {
  month: "long",
  year: "numeric",
  timeZone: "Africa/Cairo",
});

/** Arabic month label for a row's coverage month (plain date, no TZ shift). */
function coverageMonthLabel(row: DriverSubscription): string {
  if (!row.coverage_month) return "الشهر الحالي";
  const [year, month] = row.coverage_month.split("-").map(Number);
  if (!year || !month) return "الشهر الحالي";
  return monthFormatter.format(new Date(Date.UTC(year, month - 1, 15)));
}

/**
 * Admin queue for driver subscription payments (Taha, 2026-12-15):
 * proof submitted -> view screenshot -> confirm receipt (activates for
 * the period) or reject with a reason the driver sees. Rendered inside
 * the admin verifications page; RLS keeps rows + proof files
 * admin/owner-only.
 */
export default function AdminDriverSubscriptions() {
  const [rows, setRows] = useState<SubscriptionRow[]>([]);
  const [activeCount, setActiveCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  // Handler epoch (subscription-card #196 pattern): invalidation clears
  // rows and the admin page unmounts this queue, but an in-flight
  // review/refund/proof-view would still execute its write (or open the
  // proof) under the new live session. Capture + stale-guard handlers.
  const identityEpochRef = useRef(0);
  // Confirm/reject/refund are money decisions sharing one busyId and
  // one error/feedback slot, but each button disabled only its own
  // row: acting on driver B while A's decision was in flight ran
  // both handlers, B overwrote busyId, and A finishing cleared it
  // while B was still running — re-enabling B for a duplicate submit
  // whose 0-row status-guard result grafted a state-changed error
  // over the success feedback. One synchronous lock for both write
  // handlers (matches/subscription-card pattern); token-checked
  // release so a stale finally never clears a newer action's lock.
  // viewProof stays unlocked: it is a read-only signed URL.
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

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    const db = getDb();
    if (!db) {
      setLoading(false);
      return;
    }
    // Actionable rows only, oldest first (FIFO): reviewing clears rows
    // and the next load brings the following batch. The previous single
    // query mixed in 'active'/'awaiting_payment' rows under the same
    // oldest-100 cap, so once 100 rows existed a NEW payment proof
    // (newest created_at) fell off the queue — driver paid, never
    // activated, no error anywhere. The active count is a separate
    // exact-count query with subscriptionIsActive()'s date semantics
    // (future-dated renewals and expired rows do not count).
    const nowIso = new Date().toISOString();
    const [queueResult, countResult] = await Promise.all([
      db
        .from("driver_subscriptions")
        .select("*")
        .in("status", ["proof_submitted", "cancel_requested"])
        .order("created_at", { ascending: true })
        .limit(100),
      db
        .from("driver_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("status", "active")
        .or(`starts_at.is.null,starts_at.lte.${nowIso}`)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
    ]);
    if (stale()) return;
    if (queueResult.error || countResult.error) {
      setError("مقدرناش نحمّل طلبات الاشتراك.");
      setLoading(false);
      return;
    }
    const subs = (queueResult.data ?? []) as DriverSubscription[];
    const names = new Map<string, string>();
    if (subs.length > 0) {
      const { data: profiles } = await db
        .from("user_profiles")
        .select("user_id, full_name")
        .in(
          "user_id",
          subs.map((s) => s.user_id),
        );
      for (const p of (profiles ?? []) as Array<{
        user_id: string;
        full_name: string | null;
      }>) {
        names.set(p.user_id, p.full_name ?? "سائق");
      }
    }
    if (stale()) return;
    setActiveCount(countResult.count ?? 0);
    setRows(
      subs.map((s) => ({ ...s, driverName: names.get(s.user_id) ?? "سائق" })),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
    setRows([]);
    setActiveCount(0);
    setBusyId(null);
    setError(null);
    setFeedback(null);
    setLoading(true);
    void load();
  });

  async function viewProof(row: SubscriptionRow) {
    if (!row.proof_s3_key) return;
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    const win = window.open("", "_blank");
    if (win) win.opener = null;
    try {
      const url = await getVerificationDownloadUrl(row.proof_s3_key);
      if (stale()) {
        win?.close();
        return;
      }
      if (win) win.location.assign(url);
      else setError("المتصفح منع فتح نافذة جديدة. اسمح بالنوافذ المنبثقة وجرّب تاني.");
    } catch {
      if (win) win.close();
      if (!stale()) setError("مقدرناش نفتح صورة التحويل.");
    }
  }

  async function review(row: SubscriptionRow, approve: boolean) {
    // Acquire before the reject prompt: the prompt is part of the
    // decision, and no other row's decision may start under it.
    const token = acquireAction();
    if (!token) return;
    try {
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    const db = getDb();
    if (!db) return;
    let reason: string | null = null;
    if (!approve) {
      reason = window.prompt("اكتب سبب الرفض — هيظهر للسائق");
      if (reason === null) return;
      reason = reason.trim() || "إثبات الدفع مش واضح. ارفع صورة أوضح.";
    }
    // Account may have switched while the prompt was open: the row is
    // the previous admin's queue, never decide it as the new identity.
    if (stale()) return;
    setBusyId(row.id);
    setError(null);
    setFeedback(null);
    // Status guard: this card may be stale (another admin/tab already
    // decided). Without it, rejecting from a stale «قيد المراجعة» card
    // would deactivate a subscription that was already approved and
    // paid for — the DB guard permits admin rejection from any state.
    const { data, error: updateError } = await db
      .from("driver_subscriptions")
      .update(
        approve
          ? { status: "active" }
          : { status: "rejected", rejection_reason: reason },
      )
      .eq("id", row.id)
      .eq("status", "proof_submitted")
      .select("id, status, expires_at");
    if (stale()) return;
    setBusyId(null);
    const updated = ((data ?? []) as Array<{ status: string }>)[0];
    if (updateError) {
      setError("مقدرناش نسجّل القرار. حدّث الصفحة وجرّب تاني.");
      return;
    }
    if (!updated || updated.status !== (approve ? "active" : "rejected")) {
      setError(
        "الطلب ده حالته اتغيّرت من ساعة ما فتحت الصفحة — ممكن يكون اتراجع قبل كده. حدّثنا القائمة، راجع الحالة الحالية قبل أي قرار.",
      );
      void load();
      return;
    }
    setFeedback(
      approve
        ? isFutureCoverage(row)
          ? `اتأكد تجديد ${row.driverName} لشهر ${coverageMonthLabel(row)} — هيشتغل من أول الشهر.`
          : `اتفعّل اشتراك ${row.driverName}.`
        : `اترفض إثبات دفع ${row.driverName} واتسجّل السبب.`,
    );
    void load();
    } finally {
      releaseAction(token);
    }
  }

  if (loading) return <div aria-busy="true" aria-label="بنحمّل اشتراكات السائقين" className="fs-skel h-36" />;

  const pending = rows.filter((r) => r.status === "proof_submitted");
  const cancellations = rows.filter((r) => r.status === "cancel_requested");

  async function markRefundSent(row: SubscriptionRow) {
    const token = acquireAction();
    if (!token) return;
    try {
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    const db = getDb();
    if (!db) return;
    setBusyId(row.id);
    setError(null);
    setFeedback(null);
    const { data, error: updateError } = await db
      .from("driver_subscriptions")
      .update({ status: "cancelled" })
      .eq("id", row.id)
      .eq("status", "cancel_requested")
      .select("id, status");
    if (stale()) return;
    setBusyId(null);
    const updated = ((data ?? []) as Array<{ status: string }>)[0];
    if (updateError || !updated || updated.status !== "cancelled") {
      setError("مقدرناش نسجّل إن الفلوس اتبعتت. حدّث الصفحة وجرّب تاني.");
      return;
    }
    setFeedback(`اتسجّل إن باقي الشهر اتبعت لـ ${row.driverName} واشتراكه اتقفل.`);
    void load();
    } finally {
      releaseAction(token);
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="fs-icon-tile">
          <Wallet className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <div>
        <h2 className="text-xl font-extrabold text-[#F2F6F7]">
          اشتراكات السائقين
          {pending.length > 0 ? (
            <span className="fs-pill fs-pill-wait ms-2">{pending.length} مستني</span>
          ) : null}
        </h2>
        {pending.length > 0 || cancellations.length > 0 ? (
          <p className="mt-2 text-[#9BAEB3]">
            إثباتات دفع الاشتراك الشهري (٢٠٠ جنيه إنستاباي) اللي مستنية
            تأكيدك. التأكيد بيفعّل السائق لآخر شهر الاشتراك المكتوب على
            كل طلب — التجديد المبكر بيشتغل من أول الشهر الجاي لوحده.
          </p>
        ) : null}
        </div>
      </div>

      {error ? (
        <p className="rounded-xl border border-red-100 bg-red-50 p-4 text-sm font-bold text-[#F87171]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p className="rounded-xl border border-green-100 bg-green-50 p-4 text-sm font-bold text-[#16A34A]">
          {feedback}
        </p>
      ) : null}

      {cancellations.map((row) => (
        <article
          key={row.id}
          className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4"
        >
          <div>
            <h3 className="font-extrabold text-amber-900">
              {row.driverName} لغى الاشتراك
            </h3>
            {Number(row.refund_amount_egp ?? 0) === 0 && row.proof_s3_key ? (
              <p className="mt-1 text-sm leading-7 text-amber-900">
                ده إثبات تجديد شهر {coverageMonthLabel(row)} اتقفل مع
                إلغاء الاشتراك قبل ما يتأكد. شوف صورة التحويل: لو الـ٢٠٠
                جنيه وصلت فعلًا، رجّعها له على إنستاباي{" "}
                <span dir="ltr" className="font-black">
                  {row.refund_instapay}
                </span>
                ، وبعدين اقفل الاسترداد من هنا.
              </p>
            ) : (
              <p className="mt-1 text-sm leading-7 text-amber-900">
                ابعت له {Number(row.refund_amount_egp ?? 0)} جنيه على
                إنستاباي{" "}
                <span dir="ltr" className="font-black">
                  {row.refund_instapay}
                </span>{" "}
                — ده باقي شهر {coverageMonthLabel(row)} (
                {Number(row.refund_days_remaining ?? 0)} يوم). بعد ما
                تبعت، دوس الزرار عشان الاشتراك يتقفل والسائق يشوف
                التأكيد.
              </p>
            )}
          </div>
          {row.proof_s3_key ? (
            <button
              type="button"
              onClick={() => void viewProof(row)}
              className="tap flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-white px-4 py-3 font-extrabold text-amber-900 transition active:scale-[0.98]"
            >
              <Eye className="h-4 w-4" strokeWidth={2.4} />
              شوف صورة التحويل
            </button>
          ) : null}
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() => void markRefundSent(row)}
            className="tap flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#B45309] px-4 py-3 font-bold text-white transition active:scale-[0.98] disabled:opacity-50"
          >
            {busyId === row.id ? "بنسجّل..." : "بعتّ الفلوس، اقفل الاشتراك"}
          </button>
        </article>
      ))}

      {pending.length === 0 ? (
        <p className="fs-c-empty-inline">
          <BadgeCheck className="h-5 w-5 shrink-0 text-[var(--fs-accent-text)]" strokeWidth={2.2} />
          مفيش إثباتات دفع مستنية المراجعة.
          {activeCount > 0
            ? ` فيه ${activeCount} اشتراك مفعّل حاليًا.`
            : ""}
        </p>
      ) : (
        pending.map((row) => (
          <article
            key={row.id}
            className="flex flex-col gap-3 rounded-xl border border-gray-100 bg-[#232F33] p-4"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-extrabold text-[#F2F6F7]">
                  {row.driverName}
                </h3>
                <p className="mt-1 text-sm text-[#9BAEB3]">
                  {isFutureCoverage(row)
                    ? `تجديد شهر ${coverageMonthLabel(row)}`
                    : `اشتراك شهر ${coverageMonthLabel(row)}`}{" "}
                  · {row.amount_egp} جنيه
                  {row.submitted_at
                    ? ` · اتبعت ${dateFormatter.format(new Date(row.submitted_at))}`
                    : ""}
                </p>
              </div>
              <span className="fs-pill fs-pill-wait shrink-0">
                {isFutureCoverage(row) ? "تجديد مبكر" : "قيد المراجعة"}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void viewProof(row)}
                className="tap flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-100 bg-white px-4 py-3 font-extrabold text-[#FFB03A] shadow-sm transition active:scale-[0.98]"
              >
                <Eye className="h-4 w-4" strokeWidth={2.4} />
                شوف صورة التحويل
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void review(row, true)}
                className="tap flex min-h-[48px] flex-[1.4] items-center justify-center gap-1.5 rounded-xl bg-[#059669] px-4 py-3 font-extrabold text-white shadow-[0_6px_16px_-6px_rgba(5,150,105,0.7)] transition active:scale-[0.97] disabled:opacity-50"
              >
                <Check className="h-5 w-5" strokeWidth={2.6} />
                {busyId === row.id ? "بنسجّل..." : "أكّد الاستلام وفعّل"}
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void review(row, false)}
                className="tap flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-extrabold text-[#F87171] transition active:scale-[0.97] disabled:opacity-50"
              >
                <X className="h-5 w-5" strokeWidth={2.6} />
                ارفض
              </button>
            </div>
          </article>
        ))
      )}
    </section>
  );
}

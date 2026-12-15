"use client";

import { type ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import { getDb } from "@/lib/backend";
import { Check, Copy, ShieldCheck, Upload } from "lucide-react";
import { uploadVerificationFile, verificationObjectKey } from "@/lib/upload";
import {
  DRIVER_SUBSCRIPTION,
  daysRemainingInMonth,
  refundEstimate,
  subscriptionIsActive,
  type DriverSubscription,
} from "@/lib/driver-subscription";

const dateFormatter = new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium" });
const monthFormatter = new Intl.DateTimeFormat("ar-EG", {
  month: "long",
  year: "numeric",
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

function formatMoney(value: number): string {
  return `${moneyFormatter.format(value)} جنيه`;
}

/**
 * Driver subscription panel (Taha, 2026-12-15): 200 EGP monthly, no
 * commission — the driver keeps the whole fare in cash from riders.
 * Shows status/month/dates/days remaining, proof upload when payment
 * is due, and cancel-anytime with a pro-rata refund of the remaining
 * days (server computes the real amount; this only estimates).
 */
export default function DriverSubscriptionCard({ userId }: { userId: string }) {
  const [sub, setSub] = useState<DriverSubscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [refundInstapay, setRefundInstapay] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState(false);
  const loadSeqRef = useRef(0);
  // Bumped on every identity change so an in-flight proof upload or
  // cancel from the previous account cannot graft its result (sub row,
  // error/feedback banners, busy flags) onto the new account's card.
  const identityEpochRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    const db = getDb();
    if (!db) {
      if (!stale()) setLoading(false);
      return;
    }
    const { data, error: loadError } = await db
      .from("driver_subscriptions")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (stale()) return;
    // A failed read must never render as «لسه ما اتفعّلش» with the pay
    // prompt: an already-active (or proof-pending) driver could pay a
    // second time. Unknown state gets an honest error + retry instead.
    if (loadError) {
      setLoadFailed(true);
    } else {
      setLoadFailed(false);
      setSub(((data ?? []) as DriverSubscription[])[0] ?? null);
    }
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    // Identity changed (cross-tab account switch re-renders this card
    // with the new userId): the previous driver's subscription, refund
    // InstaPay and cancel/proof actions must clear synchronously, not
    // stay actionable until the refetch resolves.
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    setSub(null);
    setLoadFailed(false);
    setUploading(false);
    setError(null);
    setFeedback(null);
    setCancelOpen(false);
    setRefundInstapay("");
    setCancelling(false);
    setCopied(false);
    setLoading(true);
    void load();
  }, [load]);

  async function handleProofSelected(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("الملف كبير. اختار صورة أقل من ١٠ ميجا.");
      input.value = "";
      return;
    }
    const epoch = identityEpochRef.current;
    const current = () => epoch === identityEpochRef.current;
    setUploading(true);
    setError(null);
    setFeedback(null);
    const objectKey = verificationObjectKey(userId, "subscription_proof", file);
    try {
      const db = getDb();
      if (!db) throw new Error("Database unavailable");
      await uploadVerificationFile(file, objectKey);
      // Identity switched mid-upload: writing now would attach this
      // account's proof file to the new account's cycle (the insert
      // guard forces user_id to the live session). Stop before the
      // write; the orphaned upload is left for storage cleanup.
      if (!current()) return;
      // Resubmit on the open cycle; a finished cycle (cancelled /
      // expired / active-past-month) opens a fresh one instead.
      let saved: DriverSubscription;
      if (
        sub &&
        (sub.status === "awaiting_payment" ||
          sub.status === "proof_submitted" ||
          sub.status === "rejected")
      ) {
        const { data, error: updateError } = await db
          .from("driver_subscriptions")
          .update({ proof_s3_key: objectKey })
          .eq("id", sub.id)
          .select("*")
          .single();
        if (updateError) throw updateError;
        saved = data as DriverSubscription;
      } else {
        const { data, error: insertError } = await db
          .from("driver_subscriptions")
          .insert({ user_id: userId, proof_s3_key: objectKey })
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
      if (saved.status !== "proof_submitted" || saved.proof_s3_key !== objectKey) {
        setSub(saved);
        setError(
          "حالة اشتراكك اتغيّرت أثناء الرفع، فالإثبات ده ما اتسجّلش للمراجعة. حدّث الصفحة وشوف حالتك الحالية قبل ما ترفع تاني.",
        );
        return;
      }
      setSub(saved);
      setFeedback(
        "وصلنا إثبات الدفع. التفعيل بيتم يدويًا بعد مراجعة الإدارة للتحويل — هنبلغك أول ما يتأكد.",
      );
    } catch {
      if (current()) {
        setError(
          "مقدرناش نسجّل إثبات الدفع. اتأكد من النت وجرّب تاني — ولو المشكلة فضلت، ابعته للإدارة مباشرة.",
        );
      }
    } finally {
      if (current()) setUploading(false);
      input.value = "";
    }
  }

  async function handleCancel() {
    if (!sub) return;
    const destination = refundInstapay.trim();
    if (destination.length < 5) {
      setError("اكتب رقم أو حساب إنستاباي اللي نرجّع لك عليه باقي الشهر.");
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
        .eq("id", sub.id)
        .select("*")
        .single();
      if (updateError) throw updateError;
      const updated = data as DriverSubscription;
      if (updated.status !== "cancel_requested") {
        throw new Error("cancel not recorded");
      }
      if (!current()) return;
      setSub(updated);
      setCancelOpen(false);
      setFeedback(
        "اتسجّل إلغاء الاشتراك. هنرجّع لك باقي الشهر على إنستاباي اللي كتبته، وهنأكد لك هنا أول ما الفلوس تتبعت.",
      );
    } catch {
      if (current()) {
        setError("مقدرناش نسجّل الإلغاء. اتأكد من النت وجرّب تاني.");
      }
    } finally {
      if (current()) setCancelling(false);
    }
  }

  if (loading) return <div aria-busy="true" aria-label="بنحمّل اشتراكك" className="fs-skel h-52" />;

  if (loadFailed) {
    return (
      <section className="fs-premium-card flex flex-col gap-4 p-4">
        <h2 className="text-xl font-extrabold text-[#F2F6F7]">اشتراك السائق</h2>
        <p className="rounded-xl border border-red-100 bg-red-50 p-4 text-sm font-bold leading-7 text-[#F87171]">
          مقدرناش نحمّل حالة اشتراكك دلوقتي، فمش هنعرض لك خطوة دفع على
          حالة مش متأكدين منها. اتأكد من النت وجرّب تاني.
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void load();
          }}
          className="tap flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
        >
          جرّب تاني
        </button>
      </section>
    );
  }

  const active = subscriptionIsActive(sub);
  const destination = DRIVER_SUBSCRIPTION.instapayDestination;
  const estimate = active ? refundEstimate(sub) : null;
  const daysLeft = active ? daysRemainingInMonth(sub) : null;
  const paidMonth = sub?.expires_at
    ? monthFormatter.format(new Date(sub.expires_at))
    : null;

  const statusLabel = active
    ? "مفعّل"
    : sub?.status === "cancel_requested"
      ? "الإلغاء اتسجّل"
      : sub?.status === "cancelled"
        ? "اتلغى"
        : sub?.status === "proof_submitted"
          ? "قيد المراجعة"
          : sub?.status === "rejected"
            ? "مرفوض"
            : sub?.status === "expired" ||
                (sub?.status === "active" && !active)
              ? "الشهر خلص"
              : "لسه ما اتفعّلش";

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="fs-price-hero">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#9BAEB3]">
              اشتراك السائق الشهري
            </p>
            <p className="mt-1 leading-none">
              <span className="text-[32px] font-bold">
                {DRIVER_SUBSCRIPTION.amountEgp}
              </span>{" "}
              <span className="text-sm font-medium text-[#9BAEB3]">جنيه / شهر</span>
            </p>
            <p className="mt-2 max-w-[270px] text-sm leading-6 text-[#9BAEB3]">
              ده كل اللي بتدفعه. أجرة رحلاتك كلها ليك كاش من الركاب — ما
              فيش نسبة خالص.
            </p>
          </div>
        <span
          className="fs-pill shrink-0 bg-[#171717] text-white"
        >
          {statusLabel}
        </span>
        </div>
      </div>

      {active ? (
        <>
          <div className="flex flex-col gap-2 rounded-xl bg-[var(--fs-surface-alt)] p-4 text-sm leading-7 text-[#F2F6F7]">
            {daysLeft !== null ? (
              <div aria-hidden="true" className="mb-1">
                <div className="h-2 overflow-hidden rounded-full bg-[var(--fs-border)]">
                  <div
                    className="h-full rounded-full bg-[#FF9605] transition-[width] duration-500"
                    style={{
                      width: `${Math.max(4, Math.min(100, (daysLeft / 30) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
            <p>
              اشتراك {paidMonth} شغال
              {sub?.starts_at ? ` من ${formatDate(sub.starts_at)}` : ""}
              {sub?.expires_at ? ` لحد ${formatDate(sub.expires_at)}` : ""}.
            </p>
            <p>
              {daysLeft !== null
                ? `فاضل ${moneyFormatter.format(daysLeft)} يوم في الشهر ده، والتجديد أول الشهر الجاي.`
                : "التجديد أول الشهر الجاي."}{" "}
              نزّل رحلتك وقت ما تكون طالع من الجامعة — إنت بتظهر للطلبة
              بس لما تنزّل رحلة، مش طول الوقت.
            </p>
          </div>

          {cancelOpen && estimate ? (
            <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="font-extrabold text-amber-900">
                تلغي الاشتراك دلوقتي؟
              </p>
              <p className="text-sm leading-7 text-amber-900">
                فاضل {moneyFormatter.format(estimate.daysRemaining)} يوم
                من الشهر، فهنرجّع لك{" "}
                <span className="font-black">
                  {formatMoney(estimate.amountEgp)}
                </span>{" "}
                على إنستاباي. بعد تأكيد الإلغاء مش هتقدر تنزّل رحلات
                جديدة، وأي رحلة شغالة دلوقتي ومحادثتها هيكملوا عادي عشان
                الركاب ما يتسابوش في النص.
              </p>
              <label className="flex flex-col gap-2 text-sm font-bold text-amber-900">
                رقم أو حساب إنستاباي اللي نرجّع لك عليه
                <input
                  type="text"
                  dir="ltr"
                  value={refundInstapay}
                  onChange={(event) => setRefundInstapay(event.target.value)}
                  placeholder="01xxxxxxxxx"
                  className="min-h-[48px] rounded-xl border border-amber-300 bg-white px-4 py-3 text-left text-[#171717]"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => void handleCancel()}
                  className="tap flex min-h-[48px] flex-1 items-center justify-center rounded-xl bg-[#B45309] px-4 py-3 font-bold text-white transition active:scale-[0.98] disabled:opacity-50"
                >
                  {cancelling ? "بنسجّل الإلغاء..." : "أكّد الإلغاء"}
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => setCancelOpen(false)}
                  className="tap flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-amber-300 bg-white px-4 py-3 font-bold text-amber-900 transition active:scale-[0.98] disabled:opacity-50"
                >
                  لأ، خلّي الاشتراك شغال
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="tap flex min-h-[48px] w-full items-center justify-center rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-bold text-[#9BAEB3] transition active:scale-[0.98]"
            >
              إلغاء الاشتراك واسترداد باقي الشهر
            </button>
          )}
        </>
      ) : sub?.status === "cancel_requested" ? (
        <p className="rounded-xl bg-[var(--fs-surface-alt)] p-4 text-sm leading-7 text-[#F2F6F7]">
          الإلغاء اتسجّل
          {sub.cancel_requested_at
            ? ` يوم ${formatDate(sub.cancel_requested_at)}`
            : ""}
          . هنرجّع لك{" "}
          <span className="font-black text-[#FFB03A]">
            {formatMoney(Number(sub.refund_amount_egp ?? 0))}
          </span>{" "}
          عن {moneyFormatter.format(Number(sub.refund_days_remaining ?? 0))}{" "}
          يوم باقيين، على إنستاباي{" "}
          <span dir="ltr" className="font-bold">
            {sub.refund_instapay}
          </span>
          . أول ما الفلوس تتبعت هنأكد لك هنا. أي رحلة شغالة ومحادثتها
          هيكملوا عادي، بس مش هتقدر تنزّل رحلات جديدة.
        </p>
      ) : (
        <>
          {sub?.status === "cancelled" ? (
            <p className="rounded-xl bg-[var(--fs-surface-alt)] p-4 text-sm leading-7 text-[#F2F6F7]">
              اشتراكك اتلغى
              {sub.refund_sent_at
                ? ` وباقي الشهر (${formatMoney(Number(sub.refund_amount_egp ?? 0))}) اتبعت لك على إنستاباي يوم ${formatDate(sub.refund_sent_at)}`
                : ""}
              . لو حبيت ترجع تنزّل رحلات، ادفع اشتراك الشهر وارفع صورة
              التحويل هنا.
            </p>
          ) : null}
          {sub?.status === "rejected" && sub.rejection_reason ? (
            <p className="rounded-xl border border-red-100 bg-red-50 p-4 text-sm font-bold text-[#F87171]">
              سبب الرفض: {sub.rejection_reason}
            </p>
          ) : null}
          {sub?.status === "proof_submitted" ? (
            <p className="rounded-xl bg-[var(--fs-surface-alt)] p-4 text-sm leading-7 text-[#F2F6F7]">
              إثبات الدفع وصل وبيتراجع. التفعيل يدوي، فممكن ياخد شوية
              وقت — أول ما يتأكد هتقدر تنزّل رحلات.
            </p>
          ) : destination ? (
            <div className="rounded-xl bg-[var(--fs-surface-alt)] p-4 text-sm leading-7 text-[#F2F6F7]">
              <p className="font-extrabold">
                ١ · حوّل {DRIVER_SUBSCRIPTION.amountEgp} جنيه إنستاباي على
                الرقم ده
              </p>
              <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-gray-100 bg-white px-4 py-3">
                <span dir="ltr" className="fs-copy-num text-lg font-extrabold text-[#F2F6F7]">
                  {destination}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(destination)
                      .then(() => {
                        setCopied(true);
                        window.setTimeout(() => setCopied(false), 2000);
                      })
                      .catch(() => setCopied(false));
                  }}
                  className="tap flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[#171717] px-4 py-2 text-sm font-extrabold text-white transition active:scale-[0.97]"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-[#34D399]" strokeWidth={2.6} />
                  ) : (
                    <Copy className="h-4 w-4" strokeWidth={2.4} />
                  )}
                  {copied ? "اتنسخ!" : "انسخ الرقم"}
                </button>
              </div>
              <p className="mt-3 text-[#9BAEB3]">
                ٢ · وبعدين ارفع صورة التحويل تحت، والتفعيل بيتم بعد ما
                الإدارة تأكد الاستلام.
              </p>
            </div>
          ) : (
            <p className="rounded-xl bg-[var(--fs-surface-alt)] p-4 text-sm leading-7 text-[#F2F6F7]">
              ادفع اشتراك الشهر إنستا باي وارفع صورة التحويل هنا.
            </p>
          )}
          <input
            id="driver-subscription-proof"
            type="file"
            accept="image/*,.pdf"
            disabled={uploading}
            onChange={(event) => void handleProofSelected(event)}
            className="hidden"
          />
          <label
            htmlFor="driver-subscription-proof"
            className={`tap fs-doc-drop flex min-h-[76px] w-full flex-col items-center justify-center gap-1.5 rounded-2xl px-4 py-3 text-sm font-bold text-[#FFB03A] active:scale-[0.98] ${
              uploading ? "pointer-events-none opacity-50" : "cursor-pointer"
            }`}
          >
            <Upload className="h-6 w-6" strokeWidth={2.2} aria-hidden="true" />
            {uploading
              ? "بنرفع إثبات الدفع..."
              : sub?.status === "proof_submitted"
                ? "ارفع صورة تحويل جديدة"
                : "ارفع صورة تحويل إنستاباي"}
            <span className="flex items-center gap-1 text-[11px] font-semibold text-[#9BAEB3]">
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2.4} />
              الصورة بتتشاف من الإدارة بس
            </span>
          </label>
        </>
      )}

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
    </section>
  );
}

"use client";

import { type ChangeEvent, useCallback, useEffect, useState } from "react";
import { getDb } from "@/lib/backend";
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

  const load = useCallback(async () => {
    const db = getDb();
    if (!db) {
      setLoading(false);
      return;
    }
    const { data, error: loadError } = await db
      .from("driver_subscriptions")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1);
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
    setUploading(true);
    setError(null);
    setFeedback(null);
    const objectKey = verificationObjectKey(userId, "subscription_proof", file);
    try {
      const db = getDb();
      if (!db) throw new Error("Database unavailable");
      await uploadVerificationFile(file, objectKey);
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
      setError(
        "مقدرناش نسجّل إثبات الدفع. اتأكد من النت وجرّب تاني — ولو المشكلة فضلت، ابعته للإدارة مباشرة.",
      );
    } finally {
      setUploading(false);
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
      setSub(updated);
      setCancelOpen(false);
      setFeedback(
        "اتسجّل إلغاء الاشتراك. هنرجّع لك باقي الشهر على إنستاباي اللي كتبته، وهنأكد لك هنا أول ما الفلوس تتبعت.",
      );
    } catch {
      setError("مقدرناش نسجّل الإلغاء. اتأكد من النت وجرّب تاني.");
    } finally {
      setCancelling(false);
    }
  }

  if (loading) return null;

  if (loadFailed) {
    return (
      <section className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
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
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-[#F2F6F7]">
            اشتراك السائق
          </h2>
          <p className="mt-2 text-[#9BAEB3]">
            اشتراك {DRIVER_SUBSCRIPTION.amountEgp} جنيه كل شهر، وهو كل
            اللي بتدفعه. الفلوس كلها ليك: بتاخد أجرتك كاش من الركاب لما
            توصلهم، وإحنا ما بناخدش نسبة من رحلاتك.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
            active
              ? "bg-green-50 text-[#16A34A]"
              : sub?.status === "proof_submitted" ||
                  sub?.status === "cancel_requested"
                ? "bg-amber-50 text-[#D97706]"
                : sub?.status === "rejected"
                  ? "bg-red-50 text-[#F87171]"
                  : "bg-gray-100 text-[#9BAEB3]"
          }`}
        >
          {statusLabel}
        </span>
      </div>

      {active ? (
        <>
          <div className="flex flex-col gap-2 rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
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
        <p className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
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
            <p className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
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
            <p className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
              إثبات الدفع وصل وبيتراجع. التفعيل يدوي، فممكن ياخد شوية
              وقت — أول ما يتأكد هتقدر تنزّل رحلات.
            </p>
          ) : destination ? (
            <div className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
              <p>
                حوّل {DRIVER_SUBSCRIPTION.amountEgp} جنيه إنستا باي على الرقم{" "}
                <span dir="ltr" className="font-black text-[#FFB03A]">
                  {destination}
                </span>{" "}
                وبعدين ارفع صورة التحويل هنا.
              </p>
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
                className="tap mt-3 min-h-[44px] rounded-xl border border-[#3B82F6] px-4 py-2 text-sm font-bold text-[#FFB03A] transition active:scale-[0.98]"
              >
                {copied ? "اتنسخ الرقم ✓" : "انسخ الرقم"}
              </button>
            </div>
          ) : (
            <p className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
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
            className={`tap flex min-h-[48px] w-full items-center justify-center rounded-xl border border-dashed border-[#3B82F6] bg-white px-4 py-3 text-sm font-bold text-[#FFB03A] transition active:scale-[0.98] ${
              uploading ? "pointer-events-none opacity-50" : "cursor-pointer"
            }`}
          >
            {uploading
              ? "بنرفع إثبات الدفع..."
              : sub?.status === "proof_submitted"
                ? "ارفع صورة تحويل جديدة"
                : "ارفع صورة تحويل إنستاباي"}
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

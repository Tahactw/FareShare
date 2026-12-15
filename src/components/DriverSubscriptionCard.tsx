"use client";

import { type ChangeEvent, useCallback, useEffect, useState } from "react";
import { getDb } from "@/lib/backend";
import { uploadVerificationFile } from "@/lib/upload";
import {
  DRIVER_SUBSCRIPTION,
  subscriptionIsActive,
  type DriverSubscription,
} from "@/lib/driver-subscription";

const dateFormatter = new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium" });

function formatDate(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : dateFormatter.format(date);
}

/**
 * Subscription step of driver activation (Taha, 2026-12-15): shown only
 * after document approval (driver_status='verified'). The driver pays
 * 200 EGP via InstaPay and uploads proof; the admin confirms receipt
 * and the account activates for the subscription period. The 10%
 * per-trip platform fee still applies on top — stated explicitly so
 * the subscription is never mistaken for commission-free rides.
 */
export default function DriverSubscriptionCard({ userId }: { userId: string }) {
  const [sub, setSub] = useState<DriverSubscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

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
    if (!loadError) {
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
    const objectKey = `verifications/${userId}/subscription_proof-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 10)}.jpg`;
    try {
      const db = getDb();
      if (!db) throw new Error("Database unavailable");
      await uploadVerificationFile(file, objectKey);
      if (sub && sub.status !== "active") {
        const { data, error: updateError } = await db
          .from("driver_subscriptions")
          .update({ proof_s3_key: objectKey })
          .eq("id", sub.id)
          .select("*")
          .single();
        if (updateError) throw updateError;
        setSub(data as DriverSubscription);
      } else {
        const { data, error: insertError } = await db
          .from("driver_subscriptions")
          .insert({ user_id: userId, proof_s3_key: objectKey })
          .select("*")
          .single();
        if (insertError) throw insertError;
        setSub(data as DriverSubscription);
      }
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

  if (loading) return null;

  const active = subscriptionIsActive(sub);
  const destination = DRIVER_SUBSCRIPTION.instapayDestination;

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-[#F2F6F7]">
            اشتراك السائق
          </h2>
          <p className="mt-2 text-[#9BAEB3]">
            مستنداتك اتوافق عليها. آخر خطوة: اشتراك{" "}
            {DRIVER_SUBSCRIPTION.amountEgp} جنيه عن{" "}
            {DRIVER_SUBSCRIPTION.periodLabel} عشان حسابك يتفعّل وتنزّل
            رحلات. رسوم المنصة ١٠٪ على كل رحلة بتفضل زي ما هي فوق
            الاشتراك.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
            active
              ? "bg-green-50 text-[#16A34A]"
              : sub?.status === "proof_submitted"
                ? "bg-amber-50 text-[#D97706]"
                : sub?.status === "rejected"
                  ? "bg-red-50 text-[#F87171]"
                  : "bg-gray-100 text-[#9BAEB3]"
          }`}
        >
          {active
            ? "مفعّل"
            : sub?.status === "proof_submitted"
              ? "قيد المراجعة"
              : sub?.status === "rejected"
                ? "مرفوض"
                : sub?.status === "expired" ||
                    (sub?.status === "active" && !active)
                  ? "منتهي"
                  : "لسه ما اتفعّلش"}
        </span>
      </div>

      {active ? (
        <p className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
          حسابك مفعّل كسائق
          {sub?.expires_at
            ? ` لحد ${formatDate(sub.expires_at)}`
            : ""}
          . نزّل رحلتك وقت ما تكون طالع من الجامعة — إنت بتظهر للطلبة
          بس لما تنزّل رحلة، مش طول الوقت.
        </p>
      ) : (
        <>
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
            <p className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
              حوّل {DRIVER_SUBSCRIPTION.amountEgp} جنيه إنستاباي على{" "}
              <span dir="ltr" className="font-black text-[#FFB03A]">
                {destination}
              </span>{" "}
              وبعدين ارفع صورة التحويل هنا.
            </p>
          ) : (
            <p className="rounded-xl bg-[#232F33] p-4 text-sm leading-7 text-[#F2F6F7]">
              هيتم إعلان بيانات الدفع إنستاباي هنا قريب. لو الإدارة
              بعتتلك البيانات مباشرة وحوّلت، ارفع صورة التحويل هنا.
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

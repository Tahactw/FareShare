"use client";

import Link from "next/link";


import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getDb,
  getLiveSessionUserId,
  type Settlement,
  type Trip,
} from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { useDialogA11y } from "@/lib/useDialogA11y";

type SettlementRecord = Pick<
  Settlement,
  | "id"
  | "trip_id"
  | "payer_id"
  | "payee_id"
  | "gross_amount_egp"
  | "platform_fee_egp"
  | "net_payee_amount_egp"
  | "status"
  | "payee_confirmed_at"
> & {
  created_at?: string | null;
  // Payer name via the list_my_payer_names RPC (SECURITY DEFINER, same
  // pattern as get_trip_members in the lobby/summary): a direct
  // user_profiles read returns only the caller's own row under RLS, and
  // the embedded join below returns null for other users under the
  // own-row-or-admin SELECT policy, so on its own it can only ever
  // resolve the caller's own row (or an admin's view).
  user_profiles?:
    | { full_name?: string | null }
    | { full_name?: string | null }[]
    | null;
};

type TripBrief = Pick<Trip, "id" | "destination_label">;

type SettlementView = {
  id: string;
  tripId: string | null;
  payerId: string | null;
  amount: number;
  fee: number;
  status: string;
  payeeConfirmedAt: string | null;
  createdAt: string | null;
  destination: string;
  payerName: string;
};

type Identity = {
  userId: string | null;
  campusId: string | null;
};

const PREVIEW_USER_ID = "preview-driver";
const primaryButtonClassName =
  "flex min-h-[48px] items-center justify-center rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButtonClassName =
  "flex min-h-[48px] items-center justify-center rounded-xl border border-[#3B82F6] px-4 py-3 font-bold text-[#FFB03A] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50";

const MOCK_SETTLEMENTS: SettlementView[] = [
  {
    id: "preview-settlement-1",
    tripId: "preview-trip-1",
    payerId: "preview-payer-1",
    amount: 85.5,
    fee: 9.5,
    status: "payer_sent",
    payeeConfirmedAt: null,
    createdAt: "2025-01-03T12:00:00.000Z",
    destination: "الجامعة - البوابة الرئيسية",
    payerName: "مريم أحمد",
  },
  {
    id: "preview-settlement-2",
    tripId: "preview-trip-2",
    payerId: "preview-payer-2",
    amount: 60,
    fee: 6.67,
    status: "pending",
    payeeConfirmedAt: null,
    createdAt: "2025-01-02T15:30:00.000Z",
    destination: "مدينة نصر",
    payerName: "عمر خالد",
  },
  {
    id: "preview-settlement-3",
    tripId: "preview-trip-3",
    payerId: "preview-payer-3",
    amount: 120,
    fee: 13.33,
    status: "settled",
    payeeConfirmedAt: "2025-01-01T18:00:00.000Z",
    createdAt: "2025-01-01T09:00:00.000Z",
    destination: "التجمع الخامس",
    payerName: "سارة محمود",
  },
];

const moneyFormatter = new Intl.NumberFormat("ar-EG", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const dateFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatMoney(amount: number): string {
  return `${moneyFormatter.format(amount)} ج.م`;
}

function formatDate(value: string | null): string {
  if (!value) return "من غير تاريخ";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "من غير تاريخ";
  return dateFormatter.format(date);
}

function numericAmount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function PreviewNotice() {
  return (
    <aside className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
      <p className="font-extrabold text-[#FFB03A]">وضع المعاينة</p>
      <p className="mt-2 text-[15px] leading-relaxed text-[#9BAEB3]">
        قاعدة البيانات مش متصلة دلوقتي. دي مستحقات تجريبية، وتأكيد الاستلام
        هنا مش هيتحفظ.
      </p>
    </aside>
  );
}

function SettlementStatusBadge({ status }: { status: string }) {
  const config =
    status === "settled"
      ? { label: "مستلم", className: "bg-green-50 text-[#16A34A]" }
      : status === "payer_sent"
        ? {
            label: "الراكب قال دفع",
            className: "bg-blue-50 text-[#FFB03A]",
          }
        : status === "pending"
          ? {
              label: "منتظر",
              className: "bg-amber-50 text-[#D97706]",
            }
          : status === "disputed"
            ? {
                label: "فيه مشكلة في الدفع",
                className: "bg-red-50 text-[#DC2626]",
              }
            : status === "waived"
              ? {
                  label: "المبلغ اتعفى منه",
                  className: "bg-gray-100 text-[#6B7280]",
                }
              : {
                  label: "حالة غير معروفة",
                  className: "bg-gray-100 text-[#6B7280]",
                };

  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${config.className}`}
    >
      {config.label}
    </span>
  );
}

export default function DriverEarningsPage() {
  const [identity, setIdentity] = useState<Identity>({
    userId: null,
    campusId: null,
  });
  const [isPreview, setIsPreview] = useState(false);
  const [driverGate, setDriverGate] = useState<null | "rider" | "pending">(null);
  const [loading, setLoading] = useState(true);
  const [settlements, setSettlements] = useState<SettlementView[]>([]);
  // Totals over ALL rows from get_my_earnings_totals: the list below is
  // capped, so client-summing it would understate a long history. Null in
  // preview (mock rows are summed client-side instead).
  const [serverTotals, setServerTotals] = useState<{
    settled: number;
    feesSettled: number;
    waiting: number;
    feesWaiting: number;
  } | null>(null);
  const [selectedSettlement, setSelectedSettlement] =
    useState<SettlementView | null>(null);
  const [confirming, setConfirming] = useState(false);
  const receiptDialogRef = useDialogA11y<HTMLElement>(
    selectedSettlement !== null,
    () => {
      if (!confirming) setSelectedSettlement(null);
    },
  );
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const userId = identity.userId ?? (isPreview ? PREVIEW_USER_ID : null);

  // Sequence guard (vehicles loadSeqRef pattern): a load started for the
  // previous account must not commit after a cross-tab identity change
  // cleared the page.
  const loadSeqRef = useRef(0);

  const loadPage = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    setLoading(true);
    setError(null);

    // Session-strict identity (PRs #31/#32/#33 pattern): resolve from the
    // live session ONLY — a stale localStorage id used to skip the sign-in
    // screen for an expired session and show the wrong "verified drivers
    // only" gate instead (the role query returns null as anon). A signed-in
    // user with cleared localStorage is still resolved from the live
    // session (Round 17 state preserved).
    const liveUserId = await getLiveSessionUserId();
    if (stale()) return;
    const campusId = window.localStorage.getItem("fareshare_campus_id");
    setIdentity({ userId: liveUserId, campusId });

    const db = getDb();

    if (!db) {
      setIsPreview(true);
      setServerTotals(null);
      setSettlements(MOCK_SETTLEMENTS);
      setLoading(false);
      return;
    }

    setIsPreview(false);

    if (!liveUserId) {
      setServerTotals(null);
      setSettlements([]);
      setLoading(false);
      return;
    }

    // Role gate (Gemini modification prompt, 2026-12-09): the earnings page
    // belongs to verified drivers only.
    try {
      const ownProfile = await db
        .from("user_profiles")
        .select("driver_status")
        .eq("user_id", liveUserId)
        .maybeSingle();
      if (stale()) return;
      // A failed role read must NOT look like "not a verified driver":
      // PostgREST resolves fetch rejections with {error, data: null}
      // instead of throwing (PR #96 finding), so without this throw a
      // transient blip would set driverGate("rider") and tell a verified
      // driver the page is for verified drivers only. Throwing lands in
      // the catch below, which falls through to the settlements load —
      // on the same outage that load fails too and shows the honest
      // load error instead.
      if (ownProfile.error) throw ownProfile.error;
      const driverStatus = (
        ownProfile.data as { driver_status?: string | null } | null
      )?.driver_status;
      if (driverStatus === "pending_review") {
        setDriverGate("pending");
        setServerTotals(null);
        setSettlements([]);
        setLoading(false);
        return;
      }
      if (driverStatus !== "verified") {
        setDriverGate("rider");
        setServerTotals(null);
        setSettlements([]);
        setLoading(false);
        return;
      }
      setDriverGate(null);
    } catch {
      if (stale()) return;
      // If the role check itself fails, fall through to the settlements
      // load — but never keep a previous load/account's gate.
      setDriverGate(null);
    }

    try {
      // Payer names come from the embedded join on settlements.payer_id:
      // settlements has two FKs to user_profiles (payer + payee), so the
      // FK name is required for PostgREST to disambiguate the embed.
      // Latest 100 rows UNION every still-actionable pending/payer_sent
      // row: history payload stops growing forever, but a payer_sent row
      // awaiting confirm-receipt can never be pushed out of the list by
      // newer settled rows. Totals come from the RPC below, not this list.
      const settlementColumns =
        "id, trip_id, payer_id, payee_id, gross_amount_egp, platform_fee_egp, net_payee_amount_egp, status, payee_confirmed_at, created_at, user_profiles!settlements_payer_id_fkey(full_name)";
      const [latestResult, actionableResult, totalsResult] =
        await Promise.all([
          db
            .from("settlements")
            .select(settlementColumns)
            .eq("payee_id", liveUserId)
            .order("created_at", { ascending: false })
            .limit(100),
          db
            .from("settlements")
            .select(settlementColumns)
            .eq("payee_id", liveUserId)
            .in("status", ["pending", "payer_sent"])
            .order("created_at", { ascending: false }),
          db.rpc("get_my_earnings_totals"),
        ]);

      if (latestResult.error) throw latestResult.error;
      if (actionableResult.error) throw actionableResult.error;
      // No capped-list fallback: summing the capped list would lie.
      if (totalsResult.error) throw totalsResult.error;

      const totalsRow = (
        Array.isArray(totalsResult.data)
          ? totalsResult.data[0]
          : totalsResult.data
      ) as Record<string, unknown> | null;
      if (stale()) return;
      setServerTotals({
        settled: numericAmount(totalsRow?.settled_net),
        feesSettled: numericAmount(totalsRow?.settled_fees),
        waiting: numericAmount(totalsRow?.waiting_net),
        feesWaiting: numericAmount(totalsRow?.waiting_fees),
      });

      const rowsById = new Map<string, SettlementRecord>();
      for (const row of [
        ...((latestResult.data ?? []) as unknown as SettlementRecord[]),
        ...((actionableResult.data ?? []) as unknown as SettlementRecord[]),
      ]) {
        if (row.id) rowsById.set(row.id, row);
      }
      const rows = Array.from(rowsById.values()).sort((a, b) =>
        String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
      );

      const tripIds = Array.from(
        new Set(
          rows
            .map((row) => row.trip_id)
            .filter(
              (id): id is string =>
                typeof id === "string" && id.length > 0,
            ),
        ),
      );

      const destinationByTrip = new Map<string, string>();
      const payerNameById = new Map<string, string>();

      // Names come from list_my_payer_names (SECURITY DEFINER) merged
      // below: the embedded join returns null for other users under the
      // own-row-or-admin user_profiles SELECT policy, so on its own it
      // can only ever resolve the caller's own row (or an admin's view);
      // a direct user_profiles read here would return only the driver's
      // own row under RLS.
      for (const row of rows) {
        const embedded = Array.isArray(row.user_profiles)
          ? row.user_profiles[0]
          : row.user_profiles;
        if (
          typeof row.payer_id === "string" &&
          row.payer_id.length > 0 &&
          embedded?.full_name
        ) {
          payerNameById.set(row.payer_id, embedded.full_name);
        }
      }

      // Fail-soft: the RPC resolves payer names the embed cannot (see the
      // type comment above); an RPC error keeps the embed-derived names.
      const payerNamesResult = await db.rpc("list_my_payer_names");
      if (!payerNamesResult.error && Array.isArray(payerNamesResult.data)) {
        for (const payer of payerNamesResult.data as Array<
          Record<string, unknown>
        >) {
          const payerId =
            typeof payer.payer_id === "string" ? payer.payer_id : "";
          const payerName =
            typeof payer.full_name === "string" ? payer.full_name : "";
          if (!payerId || !payerName) continue;
          payerNameById.set(payerId, payerName);
        }
      }

      if (tripIds.length > 0) {
        const tripsResult = await db
          .from("trips")
          .select("id,destination_label")
          .in("id", tripIds);

        if (tripsResult.error) throw tripsResult.error;

        const trips = (tripsResult.data ?? []) as unknown as TripBrief[];
        for (const trip of trips) {
          if (trip.destination_label) {
            destinationByTrip.set(trip.id, trip.destination_label);
          }
        }
      }

      const views: SettlementView[] = rows.map((row) => {
        const tripId =
          typeof row.trip_id === "string" ? row.trip_id : null;
        const payerId =
          typeof row.payer_id === "string" ? row.payer_id : null;

        return {
          id: row.id,
          tripId,
          payerId,
          amount: numericAmount(row.net_payee_amount_egp),
          fee: numericAmount(row.platform_fee_egp),
          status: String(row.status),
          payeeConfirmedAt: row.payee_confirmed_at ?? null,
          createdAt: row.created_at ?? null,
          destination:
            (tripId ? destinationByTrip.get(tripId) : null) ??
            "الوجهة مش متاحة",
          payerName:
            (payerId ? payerNameById.get(payerId) : null) ??
            "مستخدم FareShare",
        };
      });

      if (stale()) return;
      setSettlements(views);
    } catch (caughtError) {
      if (stale()) return;
      console.error(caughtError);
      // Never render a previous account's settlements under a new
      // identity, and never show «no earnings» for a failed load.
      setServerTotals(null);
      setSettlements([]);
      setError("مقدرناش نحمّل مستحقاتك. جرّب تحديث الصفحة.");
    } finally {
      if (!stale()) setLoading(false);
    }
  }, []);

  // Cross-tab sign-out / account switch: clear the previous driver's
  // settlements + payer names + amounts + server totals + driverGate +
  // open receipt sheet immediately, then reload as the live user.
  // confirmReceipt itself is already guarded (.eq payee_id + status +
  // 0-row oracle), so this closes the display leak (and the open
  // sheet) only.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    setIdentity({ userId: null, campusId: null });
    setServerTotals(null);
    setSettlements([]);
    setSelectedSettlement(null);
    setDriverGate(null);
    setConfirming(false);
    setError(null);
    setFeedback(null);
    void loadPage();
  });

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const totals = useMemo(() => {
    if (serverTotals) return serverTotals;
    return settlements.reduce(
      (result, settlement) => {
        if (settlement.status === "settled") {
          result.settled += settlement.amount;
          result.feesSettled += settlement.fee;
        } else if (
          settlement.status === "pending" ||
          settlement.status === "payer_sent"
        ) {
          result.waiting += settlement.amount;
          result.feesWaiting += settlement.fee;
        }
        return result;
      },
      { settled: 0, waiting: 0, feesSettled: 0, feesWaiting: 0 },
    );
  }, [settlements, serverTotals]);

  async function confirmReceipt() {
    if (!selectedSettlement || !userId) return;

    setConfirming(true);
    setError(null);
    setFeedback(null);

    const confirmedAt = new Date().toISOString();
    const settlementId = selectedSettlement.id;

    try {
      if (!isPreview) {
        const db = getDb();
        if (!db) throw new Error("Database unavailable");

        const result = await db
          .from("settlements")
          .update({
            payee_confirmed_at: confirmedAt,
            status: "settled",
          })
          .eq("id", settlementId)
          .eq("payee_id", userId)
          .eq("status", "payer_sent")
          .select("id");

        if (result.error) throw result.error;

        // The update matches zero rows when the settlement was already
        // confirmed or its status changed (e.g. a second tab confirmed
        // it). Without .select() that silent no-op looked like success.
        // But 0 rows with NO error ALSO happens when the RLS USING clause
        // fails — session expired / account switched, so
        // current_auth_user_id() is NULL / not the payee — and the old
        // message always claimed "already confirmed", which lies in that
        // case. Re-read the row (status only) as the oracle: a visible
        // status change proves the first case; an unreadable row proves
        // the caller lost RLS access (settlements are never deleted);
        // a still-payer_sent row is the unreachable-in-practice
        // remainder, so stay neutral. No session check here
        // (getSessionUser() returns null on any error, incl. network).
        // In the session case also reload the page so the existing
        // needs-sign-in screen (with the /auth link) shows.
        if (!result.data || result.data.length === 0) {
          const reReadResult = await db
            .from("settlements")
            .select("status")
            .eq("id", settlementId);

          if (reReadResult.error) throw reReadResult.error;

          if ((reReadResult.data ?? []).length === 0) {
            await loadPage();
            setError(
              "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            );
          } else if (
            (reReadResult.data ?? [])[0]?.status !== "payer_sent"
          ) {
            setError("التسوية دي اتأكدت قبل كده أو اتغيرت حالتها. حدّث الصفحة.");
          } else {
            setError("مقدرناش نأكد الاستلام. حدّث الصفحة وجرّب تاني.");
          }
          setSelectedSettlement(null);
          return;
        }
      }

      setServerTotals((current) =>
        current
          ? {
              settled: current.settled + selectedSettlement.amount,
              feesSettled: current.feesSettled + selectedSettlement.fee,
              waiting: current.waiting - selectedSettlement.amount,
              feesWaiting: current.feesWaiting - selectedSettlement.fee,
            }
          : current,
      );
      setSettlements((current) =>
        current.map((settlement) =>
          settlement.id === settlementId
            ? {
                ...settlement,
                status: "settled",
                payeeConfirmedAt: confirmedAt,
              }
            : settlement,
        ),
      );
      setSelectedSettlement(null);
      setFeedback("تمام، اتسجّل إنك استلمت الفلوس.");
    } catch (caughtError) {
      console.error(caughtError);
      setError("تأكيد الاستلام مااتسجّلش. جرّب تاني.");
    } finally {
      setConfirming(false);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-screen bg-[#12181A] text-[15px] leading-relaxed text-[#F2F6F7]"
      data-campus-id={identity.campusId ?? ""}
    >
      <div className="mx-auto flex max-w-[430px] flex-col gap-4 px-4 pb-10 pt-6">
        <header className="flex items-start justify-between gap-4">
          <div>
            <p className="font-bold text-[#FFB03A]">فير شير للسائقين</p>
            <h1 className="mt-2 text-2xl font-extrabold text-[#F2F6F7]">
              فلوسي ومستحقاتي
            </h1>
            <p className="mt-2 text-[#9BAEB3]">
             تابع اللي استلمته واللي لسه في الطريق ليك.
            </p>
          </div>
          {userId ? (
            <button
              type="button"
              className={`${secondaryButtonClassName} shrink-0`}
              onClick={() => void loadPage()}
              disabled={loading}
            >
              تحديث
            </button>
          ) : null}
        </header>

        {isPreview ? <PreviewNotice /> : null}

        {error ? (
          <div className="rounded-2xl border border-red-100 bg-red-50 p-4 font-bold text-[#F87171]">
            {error}
          </div>
        ) : null}

        {feedback ? (
          <div className="rounded-2xl border border-green-100 bg-green-50 p-4 font-bold text-[#16A34A]">
            {feedback}
          </div>
        ) : null}

        {loading ? (
          <div className="flex min-h-40 items-center justify-center rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <div className="flex flex-col items-center gap-4 text-[#9BAEB3]">
              <span className="h-8 w-8 animate-spin rounded-full border-4 border-blue-100 border-t-[#3B82F6]" />
              <span>بنحسب مستحقاتك...</span>
            </div>
          </div>
        ) : !userId ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <h2 className="text-lg font-extrabold text-[#F2F6F7]">
              محتاجين تسجيل الدخول
            </h2>
            <p className="mt-2 text-[#9BAEB3]">
              سجّل دخولك عشان تشوف مستحقاتك الكاش من الركاب.
            </p>
            <Link
              href="/auth?mode=signin&redirect=/driver/earnings"
              className="mt-4 block min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
            >
              تسجيل الدخول
            </Link>
          </section>
        ) : driverGate ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <h2 className="text-lg font-extrabold text-[#F2F6F7]">
              {driverGate === "pending"
                ? "طلبك كسائق قيد المراجعة"
                : "الصفحة دي للسائقين الموثّقين بس"}
            </h2>
            <p className="mt-2 text-[#9BAEB3]">
              {driverGate === "pending"
                ? "أرباحك ومساهمات الركّاب هتظهر هنا أول ما توثيقك كسائق يخلص."
                : "الأرباح هنا ملخص مساهمات الركّاب في مشاوير السائقين الموثّقين. لو عندك عربية، سجّل كسائق وابدأ."}
            </p>
            <Link
              href="/driver/vehicles"
              className="mt-4 block min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
            >
              سجّل كسائق
            </Link>
          </section>
        ) : (
          <>
            <section className="grid grid-cols-2 gap-2" aria-label="ملخص الفلوس">
              <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                <span className="inline-flex rounded-full bg-green-50 px-3 py-1 text-xs font-bold text-[#16A34A]">
                  اتستلم
                </span>
                <p className="mt-4 text-sm text-[#9BAEB3]">إجمالي المستلم</p>
                <p className="mt-2 text-xl font-extrabold text-[#F2F6F7]">
                  {formatMoney(totals.settled)}
                </p>
              </div>
              <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                <span className="inline-flex rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-[#D97706]">
                  في الانتظار
                </span>
                <p className="mt-4 text-sm text-[#9BAEB3]">المنتظر</p>
                <p className="mt-2 text-xl font-extrabold text-[#F2F6F7]">
                  {formatMoney(totals.waiting)}
                </p>
              </div>
              <div className="col-span-2 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                <p className="text-sm text-[#9BAEB3]">
                  رسوم المنصة (١٠٪):{" "}
                  <span className="font-extrabold text-[#F2F6F7]">
                    {formatMoney(totals.feesSettled)}
                  </span>{" "}
                  على المستلم، و{" "}
                  <span className="font-extrabold text-[#F2F6F7]">
                    {formatMoney(totals.feesWaiting)}
                  </span>{" "}
                  على المنتظر. — المبالغ اللي فوق هي صافي مستحقاتك بعد خصم الرسوم.
                </p>
              </div>
            </section>

            <section className="flex flex-col gap-4">
              <div>
                <h2 className="text-xl font-extrabold text-[#F2F6F7]">
                  تفاصيل المستحقات
                </h2>
                <p className="mt-2 text-[#9BAEB3]">
                  الأجرة بتتحصّل كاش من الراكب مباشرة. لو الراكب علّم إنه دفع، اتأكد إن الفلوس في إيدك وبعدين دوس «استلمت».
                </p>
              </div>

              {settlements.length === 0 ? (
                <div className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
                  <p className="font-extrabold text-[#F2F6F7]">
                    {error ? "مقدرناش نحمّل مستحقاتك" : "لسه مفيش مستحقات"}
                  </p>
                  <p className="mt-2 text-[#9BAEB3]">
                    أول ما تكمّل مشاوير، مستحقاتك هتظهر هنا مفصّلة.
                  </p>
                </div>
              ) : (
                settlements.map((settlement) => (
                  <article
                    key={settlement.id}
                    className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm text-[#9BAEB3]">صافي مستحقاتك</p>
                        <p className="mt-2 text-2xl font-extrabold text-[#F2F6F7]">
                          {formatMoney(settlement.amount)}
                        </p>
                      </div>
                      <SettlementStatusBadge status={settlement.status} />
                    </div>

                    <div className="flex flex-col gap-2 rounded-xl bg-[#232F33] p-4">
                      <div className="flex items-start justify-between gap-4">
                        <span className="text-[#9BAEB3]">الوجهة</span>
                        <span className="text-left font-bold text-[#F2F6F7]">
                          {settlement.destination}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-[#9BAEB3]">الدافع</span>
                        <span className="font-bold text-[#F2F6F7]">
                          {settlement.payerName}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-[#9BAEB3]">إجمالي من الراكب</span>
                        <span className="font-bold text-[#F2F6F7]">
                          {formatMoney(settlement.amount + settlement.fee)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-[#9BAEB3]">رسوم المنصة (١٠٪)</span>
                        <span className="font-bold text-[#F2F6F7]">
                          {formatMoney(settlement.fee)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-[#9BAEB3]">صافي ليك</span>
                        <span className="font-bold text-[#FFB03A]">
                          {formatMoney(settlement.amount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-[#9BAEB3]">التاريخ</span>
                        <span className="text-sm text-[#F2F6F7]">
                          {formatDate(settlement.createdAt)}
                        </span>
                      </div>
                    </div>

                    {settlement.status === "payer_sent" ? (
                      <>
                        <p className="rounded-xl bg-blue-50 p-4 text-sm text-[#FFB03A]">
                          الراكب قال إنه دفع كاش. متأكدش الاستلام إلا بعد ما الفلوس
                          تبقى في إيدك فعلاً.
                        </p>
                        <button
                          type="button"
                          className={`${primaryButtonClassName} w-full`}
                          onClick={() => setSelectedSettlement(settlement)}
                        >
                          استلمت
                        </button>
                      </>
                    ) : null}

                    {settlement.status === "settled" &&
                    settlement.payeeConfirmedAt ? (
                      <p className="text-sm text-[#16A34A]">
                        اتأكد الاستلام: {formatDate(settlement.payeeConfirmedAt)}
                      </p>
                    ) : null}
                  </article>
                ))
              )}
            </section>
          </>
        )}
      </div>

      {selectedSettlement ? (
        <div
          data-dialog-root
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          role="presentation"
          onClick={() => {
            if (!confirming) setSelectedSettlement(null);
          }}
        >
          <section
            ref={receiptDialogRef}
            dir="rtl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="receipt-confirmation-title"
            className="flex w-full max-w-[430px] flex-col gap-4 rounded-t-3xl bg-white p-4 pb-8 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mx-auto h-1 w-16 rounded-full bg-gray-200" />
            <div>
              <h2
                id="receipt-confirmation-title"
                className="text-xl font-extrabold text-[#F2F6F7]"
              >
                متأكد إنك استلمت؟
              </h2>
              <p className="mt-2 text-[#9BAEB3]">
                هتأكد استلام {formatMoney(selectedSettlement.amount)} من{" "}
                {selectedSettlement.payerName}. التأكيد ده بيقفل التسوية.
              </p>
            </div>

            <button
              type="button"
              className={`${primaryButtonClassName} w-full`}
              disabled={confirming}
              onClick={() => void confirmReceipt()}
            >
              {confirming ? "بنسجّل الاستلام..." : "آه، الفلوس وصلت"}
            </button>
            <button
              type="button"
              className={`${secondaryButtonClassName} w-full`}
              disabled={confirming}
              onClick={() => setSelectedSettlement(null)}
            >
              لسه مش متأكد
            </button>
          </section>
        </div>
      ) : null}
    </main>
  );
}

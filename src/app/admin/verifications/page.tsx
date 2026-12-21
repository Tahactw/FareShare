"use client";


import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getVerificationDownloadUrl } from "@/lib/upload";
import { getDb, getSessionUser, isBackendConfigured } from "@/lib/backend";
import AdminDriverSubscriptions from "@/components/AdminDriverSubscriptions";
import AdminSafetyReports from "@/components/AdminSafetyReports";
import { AdminQueueOps } from "@/components/AdminQueueOps";
import {
  cursorFilter,
  matchesQueueSearch,
  mergeQueueRows,
  refreshQueueRows,
  queueStats,
} from "@/lib/admin-queue";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import { errorCode } from "@/lib/safe-error-log";
import {
  capCodePoints,
  stripInvisibleControlsMultiline,
} from "@/lib/invisible-controls";
import type { UserProfile, VerificationSubmission } from "@/lib/backend";
import {
  BadgeCheck,
  Car,
  Check,
  Eye,
  FileCheck2,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";

type AdminProfile = Pick<UserProfile, "role_flags">;
type JoinedProfile = Pick<
  UserProfile,
  "full_name" | "faculty" | "university_email" | "gender"
> & {
  // Embedded via user_profiles.campus_id -> campuses(id); PostgREST
  // may return object or single-element array depending on inference.
  campuses: { name: string } | { name: string }[] | null;
};
type QueueVehicle = {
  driver_id: string;
  make: string;
  model: string;
  model_year: number;
  color: string;
  plate_number: string;
  max_passenger_seats: number;
  verification_status: string;
};

type QueueItem = Pick<
  VerificationSubmission,
  "id" | "user_id" | "submission_type" | "s3_object_key" | "status"
> & {
  created_at: string;
  user_profiles: JoinedProfile | JoinedProfile[] | null;
  // Registration items only: the driver's car row at load time, so the
  // admin can match the document to the car it would verify. undefined =
  // not loaded (read failed), null = driver has not added a car yet.
  vehicle?: QueueVehicle | null;
};
type Phase = "loading" | "ready" | "denied" | "error";
type Decision = "approved" | "rejected";

const TYPE_LABELS: Record<string, string> = {
  student_id: "بطاقة الطالب",
  driver_license: "رخصة القيادة",
  vehicle_registration: "رخصة السيارة",
};

const MOCK_ITEMS: QueueItem[] = [
  {
    id: "preview-submission-1",
    user_id: "preview-user-1",
    submission_type: "student_id",
    s3_object_key:
      "verifications/preview-user-1/student_id-1735689600000.jpg",
    status: "pending",
    created_at: "2025-01-01T10:30:00.000Z",
    user_profiles: {
      full_name: "مريم أحمد",
      faculty: "كلية الهندسة",
      university_email: "mariam@hu.edu.eg",
      gender: "female",
      campuses: { name: "جامعة هليوبوليس" },
    },
  } as QueueItem,
  {
    id: "preview-submission-2",
    user_id: "preview-user-2",
    submission_type: "driver_license",
    s3_object_key:
      "verifications/preview-user-2/driver_license-1735693200000.jpg",
    status: "pending",
    created_at: "2025-01-01T11:45:00.000Z",
    user_profiles: {
      full_name: "عمر خالد",
      faculty: "كلية التجارة",
      university_email: "omar@hu.edu.eg",
      gender: "male",
      campuses: { name: "جامعة هليوبوليس" },
    },
  } as QueueItem,
  {
    id: "preview-submission-3",
    user_id: "preview-user-3",
    submission_type: "vehicle_registration",
    s3_object_key:
      "verifications/preview-user-3/vehicle_registration-1735700400000.jpg",
    status: "pending",
    created_at: "2025-01-01T13:15:00.000Z",
    user_profiles: {
      full_name: "كريم محمد",
      faculty: "كلية الحاسبات والمعلومات",
      university_email: "karim@hu.edu.eg",
      gender: "male",
      campuses: { name: "جامعة هليوبوليس" },
    },
    vehicle: {
      driver_id: "preview-user-3",
      make: "Hyundai",
      model: "Elantra",
      model_year: 2022,
      color: "فضي",
      plate_number: "أ ب ج ١٢٣",
      max_passenger_seats: 3,
      verification_status: "pending",
    },
  } as QueueItem,
];

function getJoinedProfile(item: QueueItem): JoinedProfile | null {
  const joined = item.user_profiles;
  return Array.isArray(joined) ? joined[0] ?? null : joined;
}

// Gender gates female_only/male_only trips and campus is part of the
// pinned identity under review, so the admin must see both before
// approving (Gemini spec 2026-12-20: "[gender] • [campus]" line
// under faculty, onboarding labels, graceful missing-value copy).
function identityLine(profile: JoinedProfile): string {
  const gender =
    profile.gender === "female"
      ? "أنثى"
      : profile.gender === "male"
        ? "ذكر"
        : null;
  const campusRow = Array.isArray(profile.campuses)
    ? profile.campuses[0] ?? null
    : profile.campuses;
  const campus = campusRow?.name?.trim() ? campusRow.name : null;
  if (!gender && !campus) return "البيانات الشخصية غير مكتملة";
  return `${gender ?? "الجنس غير مسجل"} • ${campus ?? "الفرع غير مسجل"}`;
}

// Counts/years in Arabic-Indic numerals, matching the rest of the
// Arabic copy (٥٠٠ حرف، ٣٠ ثانية) instead of Latin digits.
function arNum(value: number): string {
  return String(value).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "تاريخ غير معروف";
  const formatted = new Intl.DateTimeFormat("ar-EG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(date);
  // A future submission date is clock/data skew, not a real filing
  // time — flag it instead of presenting it as fact.
  return date.getTime() > Date.now()
    ? `${formatted} (تاريخ في المستقبل — راجع مصدر الطلب)`
    : formatted;
}

function pendingLabel(count: number): string {
  if (count === 0) return "مفيش طلبات مستنية";
  if (count === 1) return "طلب واحد مستني";
  if (count === 2) return "طلبين مستنيين";
  if (count >= 3 && count <= 10) return `${arNum(count)} طلبات مستنية`;
  return `${arNum(count)} طلب مستني`;
}

export default function AdminVerificationsPage() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("loading");
  // Gemini Hydrogen P0: non-admins must never see admin UI. Denied
  // renders only a skeleton while this redirect fires — guest to
  // /auth (returns here after sign-in), signed-in non-admin to /home.
  const [deniedHref, setDeniedHref] = useState<string | null>(null);
  const [items, setItems] = useState<QueueItem[]>([]);
  // Exact pending backlog (null = unknown: preview, or the count query
  // failed). The queue itself loads only the oldest 100 per type, so
  // items.length alone undercounts the header and — after review()
  // filters the loaded batch locally with no refill — falsely renders
  // the all-clear empty state while pending rows remain.
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [olderThan24h, setOlderThan24h] = useState<number | null>(null);
  const [queueQuery, setQueueQuery] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [preview, setPreview] = useState(false);
  const [adminId, setAdminId] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // Which decision is saving, so the «بنحفظ…» label sits on the button
  // that was actually tapped instead of always on approve.
  const [busyDecision, setBusyDecision] = useState<Decision | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  // Gemini GROUP C: inline rejection drawer (quick reason chips +
  // free text) instead of the browser prompt — reason still required and
  // still shown to the user, just faster and consistent for admins.
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Sequence guard (vehicles/earnings loadSeqRef pattern): a load started
  // for the previous admin must not commit its queue after a cross-tab
  // identity change cleared the page.
  const loadSeqRef = useRef(0);
  // loadMore token: cursor pagination had no epoch/seq guard, so a
  // page resolving after a cross-tab account switch merged the
  // previous admin's rows into the new identity's queue. Invalidation
  // bumps this; only the current token commits or clears loadingMore.
  const loadMoreSeqRef = useRef(0);
  // Handler epoch (profile #191 / lobby #206 pattern): invalidation
  // clears the queue, but an in-flight review()/view-document from the
  // previous admin would otherwise keep executing under the new live
  // session (reviewed_by misattributed to the old admin, flips run as
  // the new identity) and graft its notice/error/busy-clear onto the
  // new admin's page. Handlers capture the epoch and abort before each
  // write / guard every post-await setState when it changes.
  const identityEpochRef = useRef(0);
  // Cross-action lock (AdminDriverSubscriptions pattern): busyId is
  // state, so disabled={busyId !== null} only bites after re-render —
  // a fast double-tap, or approving one item then acting on another
  // (or approve+reject on the same item) inside that gap, started two
  // concurrent review() runs sharing one busyId/notice/actionError and
  // reject drawer; the first finally re-enabled every button while the
  // second was still in flight. The symbol token is acquired
  // synchronously, released only by its owner, and dropped on identity
  // invalidation so a stale finally cannot clear the new admin's lock.
  const actionLockRef = useRef<symbol | null>(null);
  // In-flight document views, keyed epoch:itemId (refund-proof
  // viewer pattern): the document button is disabled only by review
  // busyId, which its handler never sets, so a double-tap spawned
  // twin tabs and minted twin signed URLs for the same student ID /
  // vehicle document. Keyed per item so another item's document is
  // never blocked, and a stale identity's finally deletes only its
  // own key.
  const viewingDocumentKeysRef = useRef<Set<string>>(new Set());
  // Mirror for the silent-refresh commit guard: load() is a stable
  // callback, so it reads the drawer state through this ref.
  const rejectingIdRef = useRef<string | null>(null);
  rejectingIdRef.current = rejectingId;

  const load = useCallback(async (silent = false): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    // Silent auto-refresh (below) must never flip the page to its
    // loading skeleton or wipe the admin's notice/action feedback,
    // and its payload is discarded if a review started or the reject
    // drawer opened while the request was in flight — committing
    // then could drop/reorder the row being decided.
    const silentBlocked = () =>
      silent &&
      (actionLockRef.current !== null || rejectingIdRef.current !== null);
    if (!silent) {
      setPhase("loading");
      setLoadError("");
      setActionError("");
      setNotice("");
    }
    // Fail-closed admin guard (#989): until role_flags proves "admin"
    // in THIS load, no admin header/card/retry may render — the only
    // exits are the skeleton and a silent redirect (guest to /auth,
    // signed-in non-admin to /home). verifiedAdmin gates the error
    // card below so it can only ever show to a proven admin.
    let verifiedAdmin = false;
    let sawUser = false;
    const deny = (href: string): boolean => {
      setPreview(false);
      setAdminId("");
      setItems([]);
      setPendingCount(null);
      setOlderThan24h(null);
      setDeniedHref(href);
      setPhase("denied");
      return true;
    };

    try {
      const db = getDb();
      // Round 16: resolve the admin from the live session only — a stale
      // stored id must never stand in for the signed-in admin, because
      // review() records reviewed_by and it must match the real reviewer.
      const sessionUser = await getSessionUser();
      if (stale()) return true;
      const userId = sessionUser?.id ?? null;

      if (!db) {
        if (silent) return false;
        // Preview seed is only for a genuinely unconfigured backend.
        // getDb() is also null when a configured backend failed to
        // initialise — seeding MOCK_ITEMS then would show fake pending
        // submissions (with review actions) to a real admin instead
        // of the load error. Same gate as AdminDriverSubscriptions.
        if (isBackendConfigured()) {
          // Admin cannot be verified without a db, so fail closed
          // (#989): silent redirect instead of an admin error card
          // with a retry that any non-admin could see and tap.
          return deny(userId ? "/home" : "/auth?next=/admin/verifications");
        }
        setPreview(true);
        setAdminId(userId ?? "preview-admin");
        setItems(MOCK_ITEMS);
        setPendingCount(null);
        setPhase("ready");
        return true;
      }

      if (!userId) {
        // Even on silent refresh: a session that ended while the
        // queue was open must not leave admin rows on screen.
        return deny("/auth?next=/admin/verifications");
      }
      sawUser = true;

      setPreview(false);
      const { data: profileData, error: profileError } = await db
        .from("user_profiles")
        .select("user_id, role_flags")
        .eq("user_id", userId)
        .limit(1);

      if (stale()) return true;
      if (profileError) throw profileError;

      const profiles = (profileData ?? []) as unknown as AdminProfile[];
      const profile = profiles[0] ?? null;
      const flags = profile?.role_flags;
      const isAdmin = Array.isArray(flags) && flags.includes("admin");

      if (!profile || !isAdmin) {
        // Even on silent refresh: a revoked admin flag must clear
        // the queue, not leave it mounted. Signed-in non-admin goes
        // home — sending him to /auth loops: sign-in returns to
        // ?next=/admin/verifications, denied again.
        return deny("/home");
      }

      verifiedAdmin = true;
      setAdminId(userId);

      // Split FIFO per submission type (mirrors the subscription queue
      // split): ONE mixed oldest-100 let 100 older student IDs hide
      // every newer driver license / car registration, delaying driver
      // approval behind an unrelated backlog. Each type now loads its
      // own oldest 100; reviewing clears rows and the next load brings
      // that type's following batch.
      const queueQuery = (type: QueueItem["submission_type"]) =>
        db
          .from("verification_submissions")
          .select(
            "id, user_id, submission_type, s3_object_key, status, created_at, user_profiles!verification_submissions_user_id_fkey(full_name, faculty, university_email, gender, campuses(name))",
          )
          .eq("status", "pending")
          .eq("submission_type", type)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .limit(100);
      const [
        studentResult,
        licenseResult,
        registrationResult,
        countResult,
        olderResult,
      ] = await Promise.all([
          queueQuery("student_id"),
          queueQuery("driver_license"),
          queueQuery("vehicle_registration"),
          // Exact backlog for the header/empty state: items.length caps
          // per type and review() removes rows locally without
          // refilling, so without this the page undercounts and can
          // claim «مفيش طلبات مستنية» while pending rows remain.
          db
            .from("verification_submissions")
            .select("id", { count: "exact", head: true })
            .eq("status", "pending"),
          // Exact SLA count: pending longer than 24h (issue #946).
          db
            .from("verification_submissions")
            .select("id", { count: "exact", head: true })
            .eq("status", "pending")
            .lt(
              "created_at",
              new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
            ),
        ]);
      const queueError =
        studentResult.error ?? licenseResult.error ?? registrationResult.error;

      if (stale() || silentBlocked()) return true;
      if (queueError) throw queueError;
      // A failed count never blocks the queue itself: pendingCount
      // stays null (unknown) and the UI says so instead of guessing.
      setPendingCount(countResult.error ? null : (countResult.count ?? null));
      setOlderThan24h(olderResult.error ? null : (olderResult.count ?? null));

      const queueItems = [
        ...((studentResult.data ?? []) as unknown as QueueItem[]),
        ...((licenseResult.data ?? []) as unknown as QueueItem[]),
        ...((registrationResult.data ?? []) as unknown as QueueItem[]),
      ].sort((a, b) => a.created_at.localeCompare(b.created_at));
      // Attach each registration applicant's car row (admin RLS allows
      // the read) so approval is matched against the actual car. A failed
      // read leaves vehicle undefined — the card says so and the approve
      // guard below refuses until a refresh loads it.
      const registrationDriverIds = Array.from(
        new Set(
          queueItems
            .filter((item) => item.submission_type === "vehicle_registration")
            .map((item) => item.user_id),
        ),
      );
      let vehiclesByDriver: Map<string, QueueVehicle> | undefined;
      if (registrationDriverIds.length > 0) {
        const { data: vehiclesData, error: vehiclesError } = await db
          .from("vehicles")
          .select(
            "driver_id, make, model, model_year, color, plate_number, max_passenger_seats, verification_status",
          )
          .in("driver_id", registrationDriverIds);
        if (!vehiclesError) {
          vehiclesByDriver = new Map<string, QueueVehicle>();
          for (const row of (vehiclesData ?? []) as unknown as QueueVehicle[]) {
            vehiclesByDriver.set(row.driver_id, row);
          }
        }
      }
      if (stale() || silentBlocked()) return true;
      const loadedVehiclesByDriver = vehiclesByDriver;
      const withVehicles = queueItems.map((item) => {
          if (
            item.submission_type !== "vehicle_registration" ||
            loadedVehiclesByDriver === undefined
          ) {
            return item;
          }
          return {
            ...item,
            vehicle: loadedVehiclesByDriver.get(item.user_id) ?? null,
          };
        });
      // Silent refresh merges the fresh first pages into any extra
      // cursor pages already loaded, so pagination does not collapse
      // every 30s, and prunes submissions reviewed elsewhere (a
      // ghost card invites a duplicate decision on a closed row).
      setItems((current) =>
        silent
          ? refreshQueueRows(
              current,
              (
                ["student_id", "driver_license", "vehicle_registration"] as const
              ).map((type) => ({
                fresh: withVehicles.filter(
                  (item) => item.submission_type === type,
                ),
                inStream: (item: QueueItem) =>
                  item.submission_type === type,
              })),
            )
          : withVehicles,
      );
      setPhase("ready");
      return true;
    } catch (error) {
      // Silent failure keeps the current queue + feedback intact; the
      // next poll retries. Never graft a blocking error over it.
      if (stale() || silent) return stale();
      console.error("verification_queue_load_failed", errorCode(error));
      // Failure before admin was proven (session/profile read): fail
      // closed with a silent redirect (#989) — the admin header +
      // retry card below is only for a verified admin whose queue
      // load failed.
      if (!verifiedAdmin) {
        return deny(sawUser ? "/home" : "/auth?next=/admin/verifications");
      }
      setItems([]);
      setPendingCount(null);
      setLoadError("مش قادرين نحمّل طلبات التوثيق دلوقتي. جرّب تاني.");
      setPhase("error");
      return false;
    }
  }, []);

  // Cross-tab sign-out / account switch: clear the previous admin's queue
  // immediately, then reload as the live user. review() already re-reads
  // the live admin at action time; this closes the display leak (queue +
  // doc links of other users staying visible after a switch).
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    // Phase must leave "ready" synchronously: AdminDriverSubscriptions
    // renders only in that phase and holds its own rows (driver names,
    // refund InstaPay numbers, decision buttons). Clearing items alone
    // left that queue mounted for the next identity until load()
    // resolved — or indefinitely if it hung.
    setPhase("loading");
    setDeniedHref(null);
    setItems([]);
    setPendingCount(null);
    setOlderThan24h(null);
    setQueueQuery("");
    loadMoreSeqRef.current += 1;
    setLoadingMore(false);
    setAdminId("");
    actionLockRef.current = null;
    setBusyId(null);
    setBusyDecision(null);
    setLoadError("");
    setActionError("");
    setNotice("");
    setRejectingId(null);
    setRejectReason("");
    void load();
  });

  useEffect(() => {
    void load();
  }, [load]);

  // New driver documents / student IDs must appear without a manual
  // reload: this queue loaded once on mount, so an admin tab left
  // open never saw new submissions and its empty-state all-clear
  // went stale. Silent refresh on a 30s visible-tab poll (heavier
  // multi-query load than the driver-side 10s cards) plus
  // focus/visibility return; only in the ready, non-preview phase,
  // skipped while a review or the reject drawer owns the page.
  // Shared poller (#939): 30s healthy cadence, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume on
  // online/visible/focus; skipped (not failed) while a review or
  // the reject drawer owns the page.
  usePolling(() => load(true), {
    intervalMs: 30_000,
    enabled: phase === "ready" && !preview,
    refreshOnFocus: true,
    canRun: () =>
      actionLockRef.current === null && rejectingIdRef.current === null,
  });


  // Cursor pagination beyond the first 100 per type (issue #946):
  // keyset on (created_at, id) per submission_type stream, merged
  // deduped into the loaded FIFO list. Vehicle rows for new
  // registration items are attached the same way load() does.
  async function loadMore() {
    const db = getDb();
    if (!db || preview || loadingMore || actionLockRef.current !== null) return;
    const epoch = identityEpochRef.current;
    const seq = ++loadMoreSeqRef.current;
    const stale = () =>
      epoch !== identityEpochRef.current || seq !== loadMoreSeqRef.current;
    setLoadingMore(true);
    try {
      const types = [
        "student_id",
        "driver_license",
        "vehicle_registration",
      ] as const;
      const pages = await Promise.all(
        types.map(async (type) => {
          const stream = items.filter((i) => i.submission_type === type);
          const cursor = stream[stream.length - 1];
          let query = db
            .from("verification_submissions")
            .select(
              "id, user_id, submission_type, s3_object_key, status, created_at, user_profiles!verification_submissions_user_id_fkey(full_name, faculty, university_email, gender, campuses(name))",
            )
            .eq("status", "pending")
            .eq("submission_type", type)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(100);
          if (cursor) query = query.or(cursorFilter(cursor));
          const { data, error } = await query;
          if (error) throw error;
          return (data ?? []) as unknown as QueueItem[];
        }),
      );
      if (stale()) return;
      const fresh = pages.flat();
      const registrationDriverIds = Array.from(
        new Set(
          fresh
            .filter((i) => i.submission_type === "vehicle_registration")
            .map((i) => i.user_id),
        ),
      );
      let vehiclesByDriver: Map<string, QueueVehicle> | undefined;
      if (registrationDriverIds.length > 0) {
        const { data: vehiclesData, error: vehiclesError } = await db
          .from("vehicles")
          .select(
            "driver_id, make, model, model_year, color, plate_number, max_passenger_seats, verification_status",
          )
          .in("driver_id", registrationDriverIds);
        if (!vehiclesError) {
          vehiclesByDriver = new Map(
            ((vehiclesData ?? []) as unknown as QueueVehicle[]).map((row) => [
              row.driver_id,
              row,
            ]),
          );
        }
      }
      const withVehicles = fresh.map((item) =>
        item.submission_type !== "vehicle_registration" ||
        vehiclesByDriver === undefined
          ? item
          : { ...item, vehicle: vehiclesByDriver.get(item.user_id) ?? null },
      );
      if (stale()) return;
      setItems((current) => mergeQueueRows(current, withVehicles));
    } catch {
      if (!stale()) setActionError("مقدرناش نحمّل اللي بعده. جرّب تاني.");
    } finally {
      if (seq === loadMoreSeqRef.current) setLoadingMore(false);
    }
  }

  const visibleItems = items.filter((item) => {
    const profile = Array.isArray(item.user_profiles)
      ? item.user_profiles[0]
      : item.user_profiles;
    return matchesQueueSearch(queueQuery, [
      profile?.full_name,
      profile?.university_email,
      profile?.faculty,
      TYPE_LABELS[item.submission_type] ?? item.submission_type,
    ]);
  });

  async function review(
    item: QueueItem,
    decision: Decision,
    reasonOverride?: string,
  ) {
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    // Another review already owns the queue: ignore silently instead of
    // grafting this click's error/feedback over the in-flight review.
    // Checked before validation so an empty-reason reject tapped during
    // a review cannot clobber its feedback either; no await between
    // this check and acquiring below, so the pair is atomic.
    if (actionLockRef.current !== null) return;
    let rejectionReason: string | null = null;

    if (decision === "rejected") {
      rejectionReason = stripInvisibleControlsMultiline(reasonOverride ?? "").trim();
      if (!rejectionReason) {
        setActionError("لازم تكتب سبب واضح للرفض — هيظهر للمستخدم.");
        setNotice("");
        return;
      }
    }
    const lockToken = Symbol();
    actionLockRef.current = lockToken;
    // Invalidate any silent refresh already in flight: its snapshot
    // predates this decision and committing it after review() filters
    // the row locally would resurrect the reviewed item.
    loadSeqRef.current += 1;
    setRejectingId(null);
    setRejectReason("");

    setBusyId(item.id);
    setBusyDecision(decision);
    setActionError("");
    setNotice("");
    let reviewedOk = false;

    try {
      if (preview) {
        setItems((current) => current.filter((row) => row.id !== item.id));
        setNotice(
          decision === "approved"
            ? "تمت الموافقة في المعاينة — من غير حفظ على قاعدة البيانات."
            : "تم الرفض في المعاينة — من غير حفظ على قاعدة البيانات.",
        );
        return;
      }

      const db = getDb();
      if (!db || !adminId) throw new Error("Admin session unavailable");
      // reviewed_by must be the live reviewer, not mount-time identity:
      // an account switch to another admin would misattribute the review.
      const liveAdmin = await getSessionUser();
      if (stale()) return;
      if (!liveAdmin || liveAdmin.id !== adminId) {
        setAdminId("");
        setItems([]);
        setDeniedHref("/auth?next=/admin/verifications");
        setPhase("denied");
        setActionError("انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.");
        return;
      }

      let shouldVerifyDriver = false;

      // Computed for both decisions, not just approvals: the 0-row oracle
      // below can reconcile a half-finished review whose RECORDED decision
      // was "approved" even when this click was "rejected", and then the
      // driver flip needs the same value. One extra SELECT on driver-doc
      // rejections; the flip itself still only runs on approvals.
      if (
        item.submission_type === "driver_license" ||
        item.submission_type === "vehicle_registration"
      ) {
        const otherType =
          item.submission_type === "driver_license"
            ? "vehicle_registration"
            : "driver_license";

        const { data: otherData, error: otherError } = await db
          .from("verification_submissions")
          .select("id")
          .eq("user_id", item.user_id)
          .eq("submission_type", otherType)
          .eq("status", "approved")
          .limit(1);

        if (stale()) return;
        if (otherError) throw otherError;
        shouldVerifyDriver = Array.isArray(otherData) && otherData.length > 0;
      }

      // The flips below run for the RECORDED decision, not necessarily the
      // clicked one: when the update below matches 0 rows because a previous
      // attempt already recorded the decision, the oracle branch sets
      // effectiveDecision to that recorded status and falls through to the
      // flips, so a half-finished review (update landed, flip failed on a
      // transient network error) is healed by the retry instead of leaving
      // the user stuck with an approved submission and an unflipped status.
      let effectiveDecision: Decision = decision;
      let alreadyReviewed = false;

      // A registration decision verifies (or bounces) the car row, so it
      // must land on the exact car identity the admin matched to the
      // document. The old flow re-read the car, compared it to the queued
      // snapshot, then updated the submission in a second request — a
      // driver identity edit between the two (guard re-pends the car)
      // was flipped straight back to "verified" by the reconcile
      // trigger, approving a car the admin never saw. The RPC
      // (20261217021000) locks the car row, pins all six identity
      // fields to the queued snapshot (or proves no car exists yet),
      // and records the decision in the same transaction.
      let reviewedRows: { id: string }[] | null;
      if (item.submission_type === "vehicle_registration") {
        if (item.vehicle === undefined) {
          // Car read failed at queue load: there is no snapshot to pin.
          setActionError(
            decision === "approved"
              ? "معرفناش نحمّل بيانات العربية — حدّث الصفحة قبل الموافقة."
              : "معرفناش نحمّل بيانات العربية — حدّث الصفحة قبل الرفض.",
          );
          return;
        }
        if (stale()) return;
        const queuedVehicle = item.vehicle;
        const { data: rpcResult, error: rpcError } = await db.rpc(
          "review_vehicle_registration",
          {
            p_submission_id: item.id,
            p_decision: decision,
            p_rejection_reason:
              decision === "rejected" ? rejectionReason : null,
            p_expect_no_vehicle: queuedVehicle === null,
            p_expected_make: queuedVehicle?.make ?? null,
            p_expected_model: queuedVehicle?.model ?? null,
            p_expected_model_year: queuedVehicle?.model_year ?? null,
            p_expected_color: queuedVehicle?.color ?? null,
            p_expected_plate_number: queuedVehicle?.plate_number ?? null,
            p_expected_max_passenger_seats:
              queuedVehicle?.max_passenger_seats ?? null,
          },
        );
        // Switch landed during the decision write: the recorded decision
        // stands (DB reconcile trigger flips atomically; the 0-row oracle
        // heals on retry), but never run the follow-up flips or graft
        // feedback under the new identity.
        if (stale()) return;
        if (rpcError) throw rpcError;
        if (rpcResult === "vehicle_changed") {
          setActionError(
            decision === "approved"
              ? "بيانات العربية اتغيّرت من ساعة ما فتحت الطلب. حدّث الصفحة وراجع الرخصة على البيانات الجديدة قبل الموافقة."
              : "بيانات العربية اتغيّرت من ساعة ما فتحت الطلب. حدّث الصفحة وراجع الرخصة على البيانات الجديدة قبل الرفض.",
          );
          return;
        }
        if (rpcResult === "reviewed") {
          reviewedRows = [{ id: item.id }];
        } else if (rpcResult === "already_reviewed") {
          // Same signal as a 0-row update: the oracle below reads the
          // recorded decision and reconciles the flips for it.
          reviewedRows = [];
        } else {
          throw new Error(
            `review_vehicle_registration returned ${String(rpcResult)}`,
          );
        }
      } else {
        if (stale()) return;
        const { data, error: reviewError } = await db
          .from("verification_submissions")
          .update({
            status: decision,
            reviewed_by: adminId,
            reviewed_at: new Date().toISOString(),
            rejection_reason:
              decision === "rejected" ? rejectionReason : null,
          })
          .eq("id", item.id)
          .eq("status", "pending")
          .select("id");
        if (stale()) return;
        if (reviewError) throw reviewError;
        reviewedRows = data as { id: string }[] | null;
      }

      // Round 18: verify a row actually changed — without .select() a
      // 0-row update (already reviewed) silently "succeeded" and the code
      // below still flipped the user's status and showed a false success.
      // A 0-row update has a second cause: the update policy needs a live
      // admin session, so an expired session (adminId is mount-time state,
      // no focus re-check) also returns 0 rows with no error — and the old
      // branch then wrongly dropped a still-pending request from the queue
      // while claiming it was already reviewed. Re-read the row as an
      // oracle (same pattern as PRs #55/#56/#57): submissions are never
      // deleted and a live admin can read any row, so an unreadable row
      // means the session ended or the account changed.
      if (!reviewedRows || reviewedRows.length === 0) {
        const { data: oracleRows, error: oracleError } = await db
          .from("verification_submissions")
          .select("id, status")
          .eq("id", item.id)
          .limit(1);
        const oracle =
          !oracleError && Array.isArray(oracleRows) && oracleRows.length > 0
            ? (oracleRows[0] as unknown as Pick<QueueItem, "id" | "status">)
            : null;
        if (stale()) return;
        if (!oracleError && !oracle) {
          setAdminId("");
          setNotice("انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.");
          setDeniedHref("/auth?next=/admin/verifications");
        setPhase("denied");
          return;
        }
        if (!oracleError && oracle && oracle.status !== "pending") {
          if (oracle.status === "approved" || oracle.status === "rejected") {
            // Recorded decision found: reconcile instead of just dropping
            // the item. The previous attempt may have recorded the decision
            // and then failed a follow-up flip (transient network error
            // between awaits) — the flips below are idempotent (approve
            // flips set the same value, reject flips are guarded on the
            // pending state), so re-running them for the RECORDED decision
            // heals the half-finished review. The clicked decision is
            // deliberately ignored here: the recorded one is the truth.
            effectiveDecision = oracle.status;
            alreadyReviewed = true;
          } else {
            // Any other recorded status (e.g. expired): nothing to
            // reconcile, just drop the item with the honest notice.
            setItems((current) => current.filter((row) => row.id !== item.id));
            // It was counted pending at load and no longer is.
            setPendingCount((current) =>
              current === null ? null : Math.max(0, current - 1),
            );
            reviewedOk = true;
            setNotice("الطلب ده اتراجع قبل كده. حدّث الصفحة عشان تشوف آخر حالة.");
            return;
          }
        }
        // Still pending, or the oracle read itself failed: never claim the
        // request was reviewed — fall through to the generic catch and keep
        // the item in the queue. (Skipped when alreadyReviewed: the recorded
        // decision was found above, so execution falls through to the flips
        // instead.)
        if (!alreadyReviewed) {
          throw new Error("verification review matched 0 rows");
        }
      }

      if (stale()) return;
      if (effectiveDecision === "approved" && item.submission_type === "student_id") {
        const { data: studentRows, error: studentError } = await db
          .from("user_profiles")
          .update({ student_status: "verified" })
          .eq("user_id", item.user_id)
          .select("user_id");

        if (stale()) return;
        if (studentError) throw studentError;
        // Same 0-row trap as review() above (R18): a bare update returns no
        // error when it matches 0 rows, so without .select() a missing
        // profile row would leave the submission approved while the user
        // stays unverified — and a retry is blocked by the 0-row guard.
        if (!studentRows || studentRows.length === 0) {
          throw new Error("student_status update matched 0 rows");
        }
      }

      // One car per driver (2026-12-10): approving the registration
      // verifies the car row itself. The DB reconcile trigger
      // (20261215170000) does this atomically with the decision; this
      // client flip is idempotent belt-and-braces. It is pinned to the
      // queued car identity: an identity edit after the decision
      // re-pends the car (guard_vehicle_write), and an unpinned flip
      // would re-verify that new, unreviewed identity. Zero rows is
      // fine (no car yet at decision time, or the car changed since —
      // either way it must stay pending for a fresh review).
      if (
        effectiveDecision === "approved" &&
        item.submission_type === "vehicle_registration" &&
        item.vehicle
      ) {
        if (stale()) return;
        const { error: vehicleError } = await db
          .from("vehicles")
          .update({ verification_status: "verified" })
          .eq("driver_id", item.user_id)
          .eq("make", item.vehicle.make)
          .eq("model", item.vehicle.model)
          .eq("model_year", item.vehicle.model_year)
          .eq("color", item.vehicle.color)
          .eq("plate_number", item.vehicle.plate_number)
          .eq("max_passenger_seats", item.vehicle.max_passenger_seats)
          .select("id");

        if (stale()) return;
        if (vehicleError) throw vehicleError;
      }

      if (effectiveDecision === "approved" && shouldVerifyDriver) {
        if (stale()) return;
        const { data: driverRows, error: driverError } = await db
          .from("user_profiles")
          .update({ driver_status: "verified" })
          .eq("user_id", item.user_id)
          .select("user_id");

        if (stale()) return;
        if (driverError) throw driverError;
        if (!driverRows || driverRows.length === 0) {
          throw new Error("driver_status update matched 0 rows");
        }
      }

      // Rejection must flip the profile to "rejected": the profile
      // re-upload form is gated on "rejected", so without this the user
      // stays "pending_review" forever — the chip keeps saying "قيد
      // المراجعة" while the rejection reason is shown and no re-apply
      // path exists. Only pending_review rows flip, so a verified driver
      // whose re-uploaded doc is rejected keeps "verified".
      if (effectiveDecision === "rejected" && item.submission_type === "student_id") {
        if (stale()) return;
        const { data: rejectRows, error: rejectError } = await db
          .from("user_profiles")
          .update({ student_status: "rejected" })
          .eq("user_id", item.user_id)
          .eq("student_status", "pending_review")
          .select("user_id");
        if (stale()) return;
        if (rejectError) throw rejectError;
        if (!rejectRows || rejectRows.length === 0) {
          console.warn("rejection_status_flip_no_rows");
        }
      }

      if (
        effectiveDecision === "rejected" &&
        (item.submission_type === "driver_license" ||
          item.submission_type === "vehicle_registration")
      ) {
        if (stale()) return;
        const { data: rejectRows, error: rejectError } = await db
          .from("user_profiles")
          .update({ driver_status: "rejected" })
          .eq("user_id", item.user_id)
          .eq("driver_status", "pending_review")
          .select("user_id");
        if (stale()) return;
        if (rejectError) throw rejectError;
        if (!rejectRows || rejectRows.length === 0) {
          console.warn("rejection_status_flip_no_rows");
        }
      }

      // Rejection must flip the car to "rejected" too: the approval path
      // above sets vehicles.verification_status to "verified", but the
      // reject path never touched it, so a rejected registration left the
      // car badge stuck on «قيد المراجعة» while the driver chip showed
      // «التوثيق مرفوض». Only pending cars flip, so a verified driver's
      // car keeps "verified" when a re-uploaded document is rejected
      // (same guard as the driver_status flip above). Pinned to the
      // queued identity like the approve flip: a car edited after the
      // decision is a new identity and must not be bounced for the old
      // document. Zero rows is fine (no car yet, or it changed since).
      if (
        effectiveDecision === "rejected" &&
        item.submission_type === "vehicle_registration" &&
        item.vehicle
      ) {
        if (stale()) return;
        const { error: vehicleError } = await db
          .from("vehicles")
          .update({ verification_status: "rejected" })
          .eq("driver_id", item.user_id)
          .eq("verification_status", "pending")
          .eq("make", item.vehicle.make)
          .eq("model", item.vehicle.model)
          .eq("model_year", item.vehicle.model_year)
          .eq("color", item.vehicle.color)
          .eq("plate_number", item.vehicle.plate_number)
          .eq("max_passenger_seats", item.vehicle.max_passenger_seats)
          .select("id");

        if (stale()) return;
        if (vehicleError) throw vehicleError;
      }

      if (stale()) return;
      setItems((current) => current.filter((row) => row.id !== item.id));
      setPendingCount((current) =>
        current === null ? null : Math.max(0, current - 1),
      );
      reviewedOk = true;
      setNotice(
        alreadyReviewed
          ? // Name the RECORDED decision: the old notice never said whether
            // it was an approval or a rejection, so an admin who clicked
            // "reject" (and typed a new reason) on a request recorded as
            // approved walked away believing the rejection landed while the
            // user was in fact verified. A freshly typed rejection reason is
            // never saved here (the update matched 0 rows), so say that too.
            `الطلب ده اتراجع قبل كده واتسجّل ${
              effectiveDecision === "approved" ? "كمقبول" : "كمرفوض"
            }${
              decision === "rejected"
                ? "، وسبب الرفض اللي كتبته ما اتحفظش"
                : ""
            }. حدّث الصفحة عشان تشوف آخر حالة.`
          : effectiveDecision === "approved"
            ? shouldVerifyDriver
              ? item.submission_type === "vehicle_registration" &&
                item.vehicle === null
                ? "تمت الموافقة، وحالة السواق بقت موثّقة لأن المستندين اتقبلوا — بس لسه مفيش عربية متسجّلة، فمش هيقدر ينشر رحلات غير لما يضيف عربية وتتوثّق ويكون توثيق الطالب ساري واشتراكه مفعّل."
                : "تمت الموافقة، وحالة السواق بقت موثّقة لأن المستندين اتقبلوا. نشر الرحلات لسه محتاج عربية موثّقة واشتراك مفعّل وتوثيق طالب."
              : item.submission_type === "driver_license" ||
                  item.submission_type === "vehicle_registration"
                ? "تمت الموافقة على المستند ده بس. حساب السواق مش هيبقى موثّق غير لما المستند التاني كمان يبقى مقبول."
                : item.submission_type === "student_id"
                  ? "تمت الموافقة، وحالة الطالب بقت موثّقة."
                  : "تمت الموافقة على الطلب بنجاح."
            : "تم رفض الطلب وتسجيل سبب الرفض. اللي كان قيد المراجعة بيبقى مرفوض ويقدر يرفع من جديد، والحساب الموثّق قبل كده بيحتفظ بتوثيقه.",
      );
    } catch (error) {
      if (stale()) return;
      console.error("verification_review_failed", errorCode(error));
      setActionError(
        "المراجعة ما اتكملتش. حدّث الصفحة واتأكد من حالة الطلب قبل ما تجرّب تاني.",
      );
    } finally {
      // Token-checked: if identity invalidation dropped the lock and a
      // new admin's review already owns it, this stale finally must not
      // release that lock or clear the new review's busy state.
      if (actionLockRef.current === lockToken) {
        actionLockRef.current = null;
        if (!stale()) {
          setBusyId(null);
          setBusyDecision(null);
        }
      }
      // Refill the queue + exact count: the local decrement alone
      // could show a false all-clear while submissions that arrived
      // after load are still pending.
      if (reviewedOk && !stale() && !preview) void load(true);
    }
  }

  useEffect(() => {
    if (phase === "denied" && deniedHref) router.replace(deniedHref);
  }, [phase, deniedHref, router]);

  // Loading/denied: skeleton only — no admin header, queue, or gate
  // copy may render before the admin check passes (Gemini P0).
  if (phase === "loading" || phase === "denied") {
    return (
      <main
        dir="rtl"
        className="min-h-full bg-[var(--fs-bg)] px-4 pb-28 pt-6 text-[14px] leading-relaxed text-[var(--fs-text)]"
      >
        <div
          role="status"
          aria-busy="true"
          aria-label={phase === "denied" ? "بنحوّلك لصفحة تانية" : "بنحمّل"}
          className="mx-auto w-full max-w-[430px] space-y-3"
        >
          <div className="fs-skel h-40 rounded-[20px]" />
          <div className="fs-skel h-40 rounded-[20px]" />
          <div className="fs-skel h-40 rounded-[20px]" />
        </div>
      </main>
    );
  }

  return (
    <main
      dir="rtl"
      className="min-h-full bg-[var(--fs-bg)] px-4 pb-28 pt-6 text-[14px] leading-relaxed text-[var(--fs-text)]"
    >
      <div className="mx-auto w-full max-w-[430px] space-y-6">
        <header className="fs-rise">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">FareShare · لوحة الأدمن</p>
            {phase === "ready" && (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--fs-orange-soft)] px-3 py-1.5 text-[12px] font-bold tabular-nums text-[var(--fs-brand-text)]">
                <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2.4} />
                قايمة التوثيق{preview ? " (معاينة)" : ""}:{" "}
                {pendingCount === null && items.length >= 100
                  ? `${arNum(items.length)} طلب مستني على الأقل`
                  : pendingLabel(pendingCount ?? items.length)}
              </span>
            )}
          </div>
          <h1 className="mt-1 text-[26px] font-bold leading-[1.35] tracking-tight">مراجعة التوثيقات</h1>
          {phase !== "error" && (
          <p className="mt-2 max-w-[340px] text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
            راجع إثباتات الاشتراك وبلاغات السلامة ومستندات التوثيق
            من هنا. موافقة بطاقة الطالب بتوثّق حالة الطالب بس، وحالة
            السواق بتبقى موثّقة لما رخصة القيادة ورخصة العربية
            يتقبلوا — ونشر الرحلات لسه محتاج توثيق طالب ساري وعربية
            موثّقة واشتراك مفعّل.
            {preview
              ? " اللي ظاهر هنا معاينة ببيانات تجريبية، وأي قرار فيها مش بيتحفظ."
              : ""}
          </p>
          )}
        </header>

        {phase === "ready" && (
          <div className="rounded-[20px] border border-[color-mix(in_srgb,var(--fs-brand)_45%,transparent)] bg-[var(--fs-orange-soft)] p-1.5 shadow-[var(--fs-shadow-card)]">
            <AdminDriverSubscriptions />
          </div>
        )}

        {phase === "ready" && <AdminSafetyReports />}



        {phase === "error" && (
          <section aria-labelledby="admin-verifications-load-error" className="fs-card space-y-4 rounded-[20px] p-5 text-center">
            <p id="admin-verifications-load-error" role="alert" className="text-[14px] font-semibold leading-relaxed text-[var(--fs-danger)]">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => void load()}
              aria-label="إعادة تحميل طلبات التوثيق"
              className="tap flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none disabled:active:scale-100"
            >
              حاول تاني
            </button>
          </section>
        )}

        {phase === "ready" && (
          <>
            {preview && (
              <aside className="rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4 text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
                <p className="text-[14px] font-bold text-[var(--fs-text)]">وضع المعاينة</p>
                <p className="mt-1">
                  الباك إند مش مهيّأ، فبنعرض بيانات تجريبية مش طلبات
                  حقيقية. أي موافقة أو رفض هنا مش بيتحفظ.
                </p>
              </aside>
            )}

            <div className="flex items-center justify-between gap-3">
              <h2 className="flex-1 text-[20px] font-bold leading-snug text-[var(--fs-text)]">
                مستندات مستنية المراجعة
              </h2>
              <button
                type="button"
                onClick={() => {
                  // Manual refresh must not race an in-flight review:
                  // load() clears feedback and replaces the queue, so a
                  // refresh tapped in the pre-render gap could resurrect
                  // the item being reviewed or wipe its result. load()
                  // itself stays unlocked so identity invalidation and
                  // mount reloads always proceed.
                  if (actionLockRef.current !== null) return;
                  void load();
                }}
                disabled={busyId !== null}
                aria-label="تحديث قايمة التوثيق"
                className="tap flex h-12 shrink-0 items-center gap-1.5 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 text-[14px] font-bold text-[var(--fs-text)] transition active:scale-[0.97] disabled:opacity-50"
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" strokeWidth={2.4} />
                تحديث
              </button>
            </div>

            <AdminQueueOps
              stats={queueStats(items, pendingCount)}
              olderThan24h={olderThan24h}
              query={queueQuery}
              onQueryChange={setQueueQuery}
              searchLabel="ابحث بالاسم أو الإيميل أو نوع المستند"
              hasMore={
                !preview &&
                pendingCount !== null &&
                pendingCount > items.length
              }
              loadingMore={loadingMore}
              onLoadMore={() => void loadMore()}
            />

            {pendingCount !== null && items.length > 0 && pendingCount > items.length && (
              <p className="text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
                الظاهر هنا{" "}
                {items.length === 1
                  ? "طلب واحد"
                  : items.length === 2
                    ? "طلبين"
                    : `${arNum(items.length)} طلب`}{" "}
                من {arNum(pendingCount)}.
                راجع دول الأول، واللي بعدهم هيظهروا لوحدهم بعد كل
                مراجعة.
              </p>
            )}

            {actionError && (
              <p
                role="alert"
                className="rounded-[20px] border border-[var(--fs-danger-border)] bg-[var(--fs-c-danger-bg)] p-4 text-[14px] font-semibold leading-relaxed text-[var(--fs-danger)]"
              >
                {actionError}
              </p>
            )}

            {notice && (
              <p
                role="status"
                className="rounded-[20px] border border-[var(--fs-success-border,var(--fs-border-subtle))] bg-[var(--fs-success-bg)] p-4 text-[14px] font-semibold leading-relaxed text-[var(--fs-success-text)]"
              >
                {notice}
              </p>
            )}

            {items.length === 0 ? (
              !preview && pendingCount !== 0 ? (
                // Loaded batch cleared (or count unknown) but the
                // backlog is not proven empty — never claim all-clear.
                <section aria-labelledby="admin-verifications-pending-heading" className="fs-card rounded-[20px] px-5 py-10 text-center">
                  <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]">
                    <ShieldCheck aria-hidden="true" className="h-7 w-7" strokeWidth={2.2} />
                  </span>
                  <h2 id="admin-verifications-pending-heading" className="mt-4 text-[20px] font-bold leading-snug tabular-nums text-[var(--fs-text)]">
                    {pendingCount !== null
                      ? `باقي ${pendingLabel(pendingCount)}`
                      : "مش متأكدين إن القايمة فاضية"}
                  </h2>
                  <p className="mx-auto mt-2 max-w-[320px] text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
                    {pendingCount !== null
                      ? "الطلبات اللي ظهرت اتراجعت، ولسه فيه طلبات تانية مستنية المراجعة. حدّث عشان تشوف اللي بعدها."
                      : "عدد الطلبات المستنية ما اتحمّلش المرة دي. حدّث عشان تتأكد قبل ما تقفل الصفحة."}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (actionLockRef.current !== null) return;
                      void load();
                    }}
                    disabled={busyId !== null}
                    className="tap flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none disabled:active:scale-100 mt-5"
                  >
                    <RefreshCw aria-hidden="true" className="h-4 w-4" strokeWidth={2.4} />
                    حدّث الطلبات
                  </button>
                </section>
              ) : (
                <section aria-labelledby="admin-verifications-empty-heading" className="fs-card rounded-[20px] px-5 py-10 text-center">
                  <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]">
                    <BadgeCheck aria-hidden="true" className="h-7 w-7" strokeWidth={2.2} />
                  </span>
                  <h2 id="admin-verifications-empty-heading" className="mt-4 text-[20px] font-bold leading-snug tabular-nums text-[var(--fs-text)]">
                    {preview
                      ? "خلصت طلبات المعاينة"
                      : "مفيش مستندات توثيق مستنية"}
                  </h2>
                  <p className="mx-auto mt-2 max-w-[320px] text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
                    {preview
                      ? "دي كانت بيانات تجريبية، ومراجعتها هنا ما حفظتش أي قرار. حدّث الصفحة عشان تعيد المعاينة."
                      : "قايمة مستندات التوثيق فاضية دلوقتي — ده ما يشملش إثباتات الاشتراك أو بلاغات السلامة اللي فوق. قايمة التوثيقات بتتحدّث لوحدها كل ٣٠ ثانية والصفحة ظاهرة، أو حدّثها يدويًا."}
                  </p>
                </section>
              )
            ) : (
              <section className="space-y-3" aria-label="طلبات التوثيق المعلقة">
                {visibleItems.map((item) => {
                  const profile = getJoinedProfile(item);
                  const isBusy = busyId === item.id;

                  return (
                    <article
                      key={item.id}
                      className="fs-card fs-rise space-y-4 rounded-[20px] p-5"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center gap-3">
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-surface-2)] text-[var(--fs-brand-text)]">
                            {item.submission_type === "vehicle_registration" ? (
                              <Car aria-hidden="true" className="h-5 w-5" strokeWidth={2.2} />
                            ) : (
                              <FileCheck2 aria-hidden="true" className="h-5 w-5" strokeWidth={2.2} />
                            )}
                          </span>
                          <h2 className="min-w-0 flex-1 text-[16px] font-bold leading-snug text-[var(--fs-text)]">
                            {TYPE_LABELS[item.submission_type] ??
                              "مستند توثيق"}
                          </h2>
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--fs-orange-soft)] px-3 py-1.5 text-[12px] font-bold tabular-nums text-[var(--fs-brand-text)]">
                            قيد المراجعة
                          </span>
                        </div>
                        {!TYPE_LABELS[item.submission_type] && (
                          <p role="alert" className="text-[13px] font-semibold leading-relaxed text-[var(--fs-danger)]">
                            نوع المستند غير معروف — راجع مصدر الطلب قبل أي قرار، لأن الموافقة هنا مش هتفعّل توثيق طالب أو سواق.
                          </p>
                        )}
                        <div>
                          <p className="text-[16px] font-bold leading-snug text-[var(--fs-text)]">
                            {profile
                            ? profile.full_name || "مستخدم بدون اسم"
                            : "بيانات الحساب مش موجودة مع الطلب ده"}
                          </p>
                          <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
                            {profile
                              ? profile.faculty || "الكلية غير مسجلة"
                              : "الاسم والكلية مش ظاهرين — راجع مصدر الطلب قبل أي قرار"}
                          </p>
                          {profile && (
                            <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
                              {identityLine(profile)}
                            </p>
                          )}
                          {profile && !profile.university_email && (
                            <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
                              الإيميل الجامعي غير مسجل مع الطلب ده
                            </p>
                          )}
                          {profile?.university_email && (
                            <p
                              dir="ltr"
                              aria-label={`الإيميل الجامعي ${profile.university_email}`}
                              className="mt-0.5 break-all text-left text-[13px] leading-relaxed text-[var(--fs-text-subtle)]"
                            >
                              {profile.university_email}
                            </p>
                          )}
                        </div>
                      </div>

                      <dl className="space-y-4 rounded-[20px] bg-[var(--fs-surface-2)] p-4">
                        <div>
                          <dt className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">
                            المستند
                          </dt>
                          <dd className="mt-1 text-[14px] font-medium leading-relaxed tabular-nums text-[var(--fs-text)]">
                            {preview
                              ? "ده ملف تجريبي في المعاينة — مفيش مستند حقيقي يتفتح هنا"
                              : item.s3_object_key
                                ? "فيه ملف مربوط بالطلب — افتحه وراجعه قبل أي قرار. الرابط بيفتح في تاب جديدة وصلاحيته ٥ دقايق، فلو انتهى ارجع وافتحه من هنا تاني"
                                : "مفيش ملف مرفوع مع الطلب ده — أي موافقة أو رفض هنا هيتسجّل من غير مستند ظاهر، فراجع مصدر الطلب الأول"}
                          </dd>
                          {item.s3_object_key && !preview ? (
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={async () => {
                                const epoch = identityEpochRef.current;
                                const viewKey = `${epoch}:${item.id}`;
                                if (viewingDocumentKeysRef.current.has(viewKey)) return;
                                viewingDocumentKeysRef.current.add(viewKey);
                                const stale = () =>
                                  epoch !== identityEpochRef.current;
                                let win: Window | null = null;
                                try {
                                  // Open synchronously: window.open after an
                                  // await is popup-blocked (Safari) silently.
                                  win = window.open("", "_blank");
                                  // The opened tab shows user-uploaded bytes served without nosniff/CSP;
                                  // it must not be able to tabnab this admin tab via window.opener.
                                  if (win) win.opener = null;
                                  const url = await getVerificationDownloadUrl(
                                    item.s3_object_key as string,
                                  );
                                  // Identity changed while fetching: never
                                  // open the previous admin's document.
                                  if (stale()) {
                                    win?.close();
                                    return;
                                  }
                                  if (win) win.location.href = url;
                                  else setActionError("المتصفح منع فتح المستند في تاب جديدة. اسمح بالنوافذ المنبثقة للموقع ده وحاول تاني.");
                                } catch (caughtError: unknown) {
                                  win?.close();
                                  if (stale()) return;
                                  const message = caughtError instanceof Error ? caughtError.message : "";
                                  if (/download_url_failed:(401|403)/.test(message)) {
                                    setAdminId("");
                                    setNotice("انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.");
                                    setDeniedHref("/auth?next=/admin/verifications");
        setPhase("denied");
                                    return;
                                  }
                                  setActionError("مش قادرين نجيب المستند دلوقتي، جرّب تاني.");
                                } finally {
                                  viewingDocumentKeysRef.current.delete(viewKey);
                                }
                              }}
                              aria-label="عرض المستند في تاب جديدة"
                              className="tap mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] px-4 text-[14px] font-bold text-[var(--fs-text)] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
                            >
                              <Eye aria-hidden="true" className="h-4 w-4" strokeWidth={2.4} />
                              عرض المستند
                            </button>
                          ) : null}
                        </div>
                        {item.submission_type ===
                          "vehicle_registration" && (
                          <div>
                            <dt className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">
                              بيانات العربية المسجّلة
                            </dt>
                            <dd className="mt-1 text-[14px] font-medium leading-relaxed tabular-nums text-[var(--fs-text)]">
                              {item.vehicle ? (
                                <>
                                  <bdi>{item.vehicle.make} {item.vehicle.model}</bdi> ·
                                  موديل {arNum(item.vehicle.model_year)} ·{" "}
                                  {item.vehicle.color} · اللوحة{" "}
                                  <bdi>{item.vehicle.plate_number}</bdi> ·{" "}
                                  {item.vehicle.max_passenger_seats > 0 ? (
                                    <>
                                      {arNum(item.vehicle.max_passenger_seats)}{" "}
                                      {item.vehicle.max_passenger_seats === 1
                                        ? "مكان"
                                        : item.vehicle.max_passenger_seats === 2
                                          ? "مكانين"
                                          : "أماكن"}
                                    </>
                                  ) : (
                                    "عدد الأماكن غير مسجل"
                                  )}{" "}
                                  ·
                                  الحالة{" "}
                                  {item.vehicle.verification_status ===
                                  "verified"
                                    ? "موثّقة"
                                    : item.vehicle.verification_status ===
                                        "pending"
                                      ? "قيد المراجعة"
                                      : item.vehicle.verification_status ===
                                          "rejected"
                                        ? "مرفوضة"
                                        : "حالة غير معروفة"}
                                </>
                              ) : item.vehicle === null ? (
                                "مفيش عربية متسجّلة للسائق دلوقتي، فالموافقة هنا مش هتوثّق عربية — ولو رخصة القيادة مقبولة أصلًا، حساب السائق هيبقى موثّق رغم كده. عشان ينشر رحلات، لسه محتاج يضيف عربية ويرفع مستندها وتتوثّق، ويكون توثيق الطالب ساري واشتراكه مفعّل."
                              ) : (
                                "معرفناش نحمّل بيانات العربية — حدّث الصفحة قبل الموافقة أو الرفض، لأن القرارين واقفين لحد ما البيانات تتحمّل."
                              )}
                            </dd>
                          </div>
                        )}
                        <div>
                          <dt className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">
                            تاريخ التقديم
                          </dt>
                          <dd className="mt-1 text-[14px] font-medium leading-relaxed tabular-nums text-[var(--fs-text)]">
                            <time dateTime={item.created_at}>
                              {formatDate(item.created_at)}
                            </time>
                          </dd>
                        </div>
                      </dl>

                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          disabled={busyId !== null}
                          aria-busy={isBusy && busyDecision === "approved"}
                          aria-label={`موافقة على ${TYPE_LABELS[item.submission_type] ?? "مستند التوثيق"}${profile?.full_name ? ` — ${profile.full_name}` : ""}`}
                          onClick={() => void review(item, "approved")}
                          className="tap flex h-[52px] items-center justify-center gap-1.5 rounded-2xl bg-[var(--fs-success)] px-3 text-[15px] font-bold text-[var(--fs-on-success)] shadow-[0_8px_20px_-8px_color-mix(in_srgb,var(--fs-success)_70%,transparent)] transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:active:scale-100"
                        >
                          <Check aria-hidden="true" className="h-5 w-5" strokeWidth={2.6} />
                          {isBusy && busyDecision === "approved"
                            ? "بنحفظ…"
                            : "موافقة"}
                        </button>
                        <button
                          type="button"
                          disabled={busyId !== null}
                          aria-label={`رفض ${TYPE_LABELS[item.submission_type] ?? "مستند التوثيق"}${profile?.full_name ? ` — ${profile.full_name}` : ""}`}
                          aria-expanded={rejectingId === item.id}
                          aria-controls={rejectingId === item.id ? `reject-drawer-${item.id}` : undefined}
                          onClick={() => {
                            setRejectingId(
                              rejectingId === item.id ? null : item.id,
                            );
                            setRejectReason("");
                          }}
                          className="tap flex h-[52px] items-center justify-center gap-1.5 rounded-2xl border border-[var(--fs-danger-border)] bg-[var(--fs-c-danger-bg)] px-3 text-[15px] font-bold text-[var(--fs-danger)] transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
                        >
                          <X aria-hidden="true" className="h-5 w-5" strokeWidth={2.6} />
                          {isBusy && busyDecision === "rejected"
                            ? "بنحفظ…"
                            : "رفض"}
                        </button>
                      </div>

                      {rejectingId === item.id ? (
                        <div
                          id={`reject-drawer-${item.id}`}
                          className="rounded-[20px] border border-[var(--fs-danger-border)] bg-[var(--fs-surface-2)] p-4"
                        >
                          <p className="text-[14px] font-bold text-[var(--fs-text)]">
                            {preview
                              ? "سبب الرفض — في المعاينة مش بيتحفظ ومش بيظهر لأي مستخدم"
                              : "سبب الرفض — هيظهر للمستخدم زي ما هو بعد حذف المسافات من الطرفين"}
                          </p>
                          <p
                            id={`reject-hint-${item.id}`}
                            className="mt-1 text-[12px] leading-relaxed text-[var(--fs-text-muted)]"
                          >
                            اختيار سبب جاهز بيبدّل أي نص كتبته في الخانة اللي تحت.
                          </p>
                          <div role="group" aria-label="أسباب رفض جاهزة" aria-describedby={`reject-hint-${item.id}`} className="mt-2.5 flex flex-wrap gap-2">
                            {[
                              "المستند مش واضح",
                              "المستند منتهي الصلاحية",
                              "البيانات مش مطابقة للحساب",
                            ].map((chip) => (
                              <button
                                key={chip}
                                type="button"
                                aria-pressed={rejectReason === chip}
                                onClick={() => setRejectReason(chip)}
                                className={`tap min-h-[44px] rounded-full border px-3.5 py-2 text-[12px] font-semibold transition active:scale-[0.97] ${
                                  rejectReason === chip
                                    ? "border-[var(--fs-danger)] bg-[var(--fs-c-danger-bg)] text-[var(--fs-danger)]"
                                    : "border-[var(--fs-border-subtle)] bg-[var(--fs-surface-1)] text-[var(--fs-text)]"
                                }`}
                              >
                                {chip}
                              </button>
                            ))}
                          </div>
                          <input
                            type="text"
                            value={rejectReason}
                            onChange={(event) =>
                              // Cap by code points (DB char_length
                              // <= 500), not maxLength's UTF-16
                              // units. IME composition left alone;
                              // capped on composition end below.
                              setRejectReason(
                                (event.nativeEvent as InputEvent).isComposing
                                  ? event.target.value
                                  : capCodePoints(event.target.value, 500),
                              )
                            }
                            onCompositionEnd={(event) =>
                              setRejectReason(
                                capCodePoints(event.currentTarget.value, 500),
                              )
                            }
                            placeholder={
                              preview
                                ? "أو اكتب سبب رفض تجريبي (٥٠٠ حرف بالكتير)..."
                                : "أو اكتب سبب الرفض للمستخدم (٥٠٠ حرف بالكتير)..."
                            }
                            aria-label="سبب الرفض"
                            aria-describedby={`reject-hint-${item.id}`}
                            className="mt-3 h-12 w-full rounded-xl border border-[var(--fs-border-strong)] bg-[var(--fs-surface-2)] px-3.5 text-[14px] text-[var(--fs-text)] outline-none transition placeholder:text-[var(--fs-text-muted)] focus:border-[var(--fs-danger)]"
                          />
                          <button
                            type="button"
                            disabled={busyId !== null || !rejectReason.trim()}
                            aria-busy={isBusy && busyDecision === "rejected"}
                            aria-label={`تأكيد رفض ${TYPE_LABELS[item.submission_type] ?? "مستند التوثيق"}${profile?.full_name ? ` — ${profile.full_name}` : ""}`}
                            onClick={() =>
                              void review(item, "rejected", rejectReason)
                            }
                            className="tap mt-3 flex h-[52px] w-full items-center justify-center rounded-2xl bg-[var(--fs-danger)] px-4 text-[15px] font-bold text-[var(--fs-on-danger)] shadow-[0_8px_20px_-8px_color-mix(in_srgb,var(--fs-danger)_70%,transparent)] transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:active:scale-100"
                          >
                            {isBusy && busyDecision === "rejected"
                              ? "بنحفظ…"
                              : "تأكيد الرفض"}
                          </button>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}

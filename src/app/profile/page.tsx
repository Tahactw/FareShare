"use client";

import { BadgeCheck, Camera, Car, ChevronLeft, FileText, GraduationCap, Lock, LogOut, Mail, Pencil, Phone, ShieldAlert, ShieldCheck, SlidersHorizontal, User, UserX } from "lucide-react";
import { FsGuestGate } from "@/components/FsPolishC";


import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AVATAR_ACCEPT, AVATAR_MIME_TYPES, AVATAR_URL_REFRESH_MS, deleteAvatarFile, deleteVerificationFile, DOCUMENT_ACCEPT, DOCUMENT_MIME_TYPES, getAvatarUrl, isAllowedUploadFile, uploadAvatar, uploadVerificationFile, verificationObjectKey, type UploadStage } from "@/lib/upload";
import { getAuth, getDb, getSessionUser, getLiveSessionUserId, isBackendConfigured } from "@/lib/backend";
import { releasePushSubscription } from "@/lib/push";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import { createPoller } from "@/lib/polling";
import { normalizeDigits } from "@/lib/normalize-digits";
import { nameInitial } from "@/lib/display-name";
import { ThemeSegmentedControl } from "@/components/ThemeToggle";
import { PushMenuItem } from "@/components/PushNotifications";
import { InstallMenuItem } from "@/components/InstallApp";
import { useToast } from "@/components/Toast";
import {
  driverGateSubscription,
  type DriverGateState,
  type DriverSubscription,
} from "@/lib/driver-subscription";
import {
  driverPublishable,
  loadDriverEligibility,
  type DriverEligibility,
} from "@/lib/driver-eligibility";

type ProfileRow = {
  id: string;
  name?: string | null;
  full_name?: string | null;
  faculty?: string | null;
  email?: string | null;
  university_email?: string | null;
  phone?: string | null;
  phone_e164?: string | null;
  rating?: number | null;
  rating_avg?: number | null;
  rating_count?: number | null;
  student_status?: string | null;
  driver_status?: string | null;
  role_flags?: string[] | null;
  avatar_key?: string | null;
  restricted_until?: string | null;
};

type SubmissionRow = {
  id: string;
  status: string;
  rejection_reason?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
};

type BlockedRow = {
  blocked_id: string;
  created_at?: string | null;
  full_name?: string | null;
};

type StatusMeta = {
  label: string;
  className: string;
};

function studentStatusMeta(status?: string | null): StatusMeta {
  switch (status) {
    case "verified":
      return {
        label: "طالب موثّق",
        className: "fs-pill fs-pill-ok",
      };
    case "pending_review":
      return {
        label: "التوثيق قيد المراجعة",
        className: "fs-pill fs-pill-wait",
      };
    case "rejected":
      return {
        label: "التوثيق مرفوض",
        className: "fs-pill fs-pill-bad",
      };
    case "expired":
      return {
        label: "التوثيق منتهي",
        className: "fs-pill fs-pill-bad",
      };
    case "suspended":
      return {
        label: "حسابك موقوف",
        className: "fs-pill fs-pill-bad",
      };
    default:
      return {
        label: "طالب غير موثّق",
        className: "fs-pill fs-pill-mute",
      };
  }
}

function driverStatusMeta(status?: string | null): StatusMeta {
  switch (status) {
    case "verified":
    case "approved":
      return {
        label: "سوّاق موثّق",
        className: "fs-pill fs-pill-ok",
      };
    case "pending_review":
    case "pending":
      return {
        label: "بيانات السوّاق قيد المراجعة",
        className: "fs-pill fs-pill-wait",
      };
    case "rejected":
      return {
        label: "توثيق السوّاق مرفوض",
        className: "fs-pill fs-pill-bad",
      };
    case "inactive":
      return {
        label: "حساب السوّاق غير نشط",
        className: "fs-pill fs-pill-mute",
      };
    case "suspended":
      return {
        label: "حساب السوّاق موقوف",
        className: "fs-pill fs-pill-bad",
      };
    default:
      return {
        label: "مش مسجّل كسوّاق",
        className: "fs-pill fs-pill-mute",
      };
  }
}

function submissionStatusMeta(status: string): StatusMeta {
  switch (status) {
    case "approved":
      return {
        label: "مقبول",
        className: "fs-pill fs-pill-ok",
      };
    case "rejected":
      return {
        label: "مرفوض",
        className: "fs-pill fs-pill-bad",
      };
    case "expired":
      return {
        label: "منتهي",
        className: "fs-pill fs-pill-bad",
      };
    default:
      return {
        label: "قيد المراجعة",
        className: "fs-pill fs-pill-wait",
      };
  }
}

const previewProfile: ProfileRow = {
  id: "preview-user",
  full_name: "سارة أحمد",
  faculty: "كلية الهندسة",
  email: "sara.ahmed@hu.edu.eg",
  phone: "01000000000",
  rating: 4.8,
  rating_count: 12,
  student_status: "unverified",
  driver_status: "not_driver",
  role_flags: [],
};

export default function ProfilePage() {
  const router = useRouter();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const driverSectionTitleId = useId();
  const verificationSectionTitleId = useId();
  const appearanceSectionTitleId = useId();
  const blockedSectionTitleId = useId();

  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [latestSubmission, setLatestSubmission] =
    useState<SubmissionRow | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [blockedUsers, setBlockedUsers] = useState<BlockedRow[]>([]);
  const [unblockPendingId, setUnblockPendingId] = useState<string | null>(null);
  const [blockListError, setBlockListError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editFaculty, setEditFaculty] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [generatedObjectKey, setGeneratedObjectKey] = useState<string | null>(
    null,
  );
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [uploadStage, setUploadStage] = useState<UploadStage | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [profileReloadKey, setProfileReloadKey] = useState(0);
  const [driverSubscriptionActive, setDriverSubscriptionActive] =
    useState<boolean | null>(null);
  // A paid proof awaiting admin confirmation (or a cancellation
  // awaiting its refund) is not «not subscribed yet»: reducing the
  // rows to the active boolean alone showed the pay-200 activation
  // pitch here to a driver who already paid (double-pay invite) or
  // is owed a refund — same fix as /driver/vehicles.
  const [driverSubscriptionPendingProof, setDriverSubscriptionPendingProof] =
    useState(false);
  const [
    driverSubscriptionCancelRequested,
    setDriverSubscriptionCancelRequested,
  ] = useState(false);
  const [driverGateState, setDriverGateState] =
    useState<DriverGateState | null>(null);
  const [driverEligibility, setDriverEligibility] =
    useState<DriverEligibility | null>(null);
  // Identity epoch: bumped on cross-tab sign-out / account switch so an
  // in-flight handler (avatar / student-ID upload, edit save, unblock)
  // cannot write the previous account's result into the new account's
  // profile state after invalidation cleared and reloaded it.
  const identityEpochRef = useRef(0);
  // Cross-action lock: avatar upload, student-ID submit, edit save,
  // unblock and logout each disabled only themselves with no synchronous
  // entry guard — a double-tap/Enter before re-render re-entered the
  // student-ID submit (two uploads, loser hits the one-pending index and
  // its duplicate error can overwrite the winner's success) and raced
  // two avatar uploads (avatar_key = last UPDATE, loser orphaned).
  // One synchronous owner-token lock, acquired after cheap validation,
  // released token-checked in finally; invalidation drops it.
  const actionLockRef = useRef<symbol | null>(null);
  // Load sequence: bumped per load, on identity invalidation, and when
  // a mutating handler acquires the action lock — so a silent refresh
  // started before an upload/save can never commit its pre-action
  // snapshot over the handler's committed state (Gemini review edit).
  const loadSeqRef = useRef(0);
  const editingRef = useRef(false);
  const loadingRef = useRef(true);
  useEffect(() => { editingRef.current = editing; }, [editing]);
  useEffect(() => { loadingRef.current = loading; }, [loading]);

  // Cross-tab sign-out / account switch: clear every private field of
  // the previous account (profile, email, submission, blocks, edit
  // form, avatar) immediately, then reload under the live identity.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    actionLockRef.current = null;
    setLoggingOut(false);
    setProfile(null);
    setUserId(null);
    setSessionEmail(null);
    setLatestSubmission(null);
    setBlockedUsers([]);
    setBlockListError(null);
    setNeedsAuth(false);
    setLoadError(null);
    setEditing(false);
    setEditFaculty("");
    setEditPhone("");
    setEditError(null);
    setSelectedFile(null);
    setUploadError(null);
    setUploadSuccess(null);
    setGeneratedObjectKey(null);
    setAvatarUrl(null);
    setAvatarError(null);
    setUploading(false);
    setAvatarBusy(false);
    setDriverSubscriptionActive(null);
    setDriverSubscriptionPendingProof(false);
    setDriverSubscriptionCancelRequested(false);
    setDriverGateState(null);
    setDriverEligibility(null);
    setSavingEdit(false);
    setUnblockPendingId(null);
    setLoading(true);
    setProfileReloadKey((key) => key + 1);
  });

  useEffect(() => {
    let active = true;
    const avatarKey = profile?.avatar_key;
    if (!avatarKey) {
      setAvatarUrl(null);
      return () => {
        active = false;
      };
    }
    setAvatarUrl(null);
    // Avatar signed URLs expire after 300s (upload.ts); this effect
    // only re-runs when the key changes, so staying on /profile past
    // five minutes left the avatar broken until reload. Re-sign on a
    // timer before expiry; a failed refresh keeps the current URL
    // (the next tick retries) instead of blanking the avatar.
    const refresh = (initial: boolean) => {
      void getAvatarUrl(avatarKey)
        .then((url) => {
          if (!active) return;
          if (url) setAvatarUrl(url);
          else if (initial) setAvatarUrl(null);
        })
        .catch(() => {
          if (active && initial) setAvatarUrl(null);
        });
    };
    refresh(true);
    // Shared poller (#939): re-sign on cadence while online/visible,
    // backoff on failure, immediate resume when back online/visible.
    const poller = createPoller(
      async () => {
        const url = await getAvatarUrl(avatarKey).catch(() => null);
        if (!active) return true;
        if (url) setAvatarUrl(url);
        return Boolean(url);
      },
      { intervalMs: AVATAR_URL_REFRESH_MS },
    );
    const onOffline = () => poller.pause();
    const onOnline = () => poller.resume();
    const onVisibility = () => {
      if (document.visibilityState === "visible") poller.resume();
      else poller.pause();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    poller.start();
    return () => {
      active = false;
      poller.stop();
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [profile?.avatar_key]);

  async function handleAvatarChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !userId) return;
    // Avatars render in a plain <img> on profile/home/lobby with no conversion, so only
    // browser-displayable types are accepted here. HEIC/HEIF would store fine but render
    // broken in browsers without HEIC support; GIF/SVG/BMP/TIFF are rejected by
    // /api/upload-url's allowlist, which used to surface as a futile "try again".
    // Verification documents keep accepting HEIC/PDF (admin-viewed); only the avatar is restricted.
    // Shared helper, not a raw file.type check: some Android pickers report
    // an empty type for a valid JPG/PNG/WebP, which the extension fallback
    // in resolvedUploadMimeType accepts (empty-type .heic/.gif still reject).
    if (!isAllowedUploadFile(file, AVATAR_MIME_TYPES)) {
      setAvatarError("اختار صورة JPG أو PNG أو WebP (١٠ ميجا أو أقل).");
      return;
    }
    // Same 10MB guard as the student-ID upload; the avatar is served to every viewer, so
    // an unbounded original must not be stored.
    if (file.size > 10 * 1024 * 1024) {
      setAvatarError("الصورة كبيرة. اختار صورة ١٠ ميجا أو أقل.");
      return;
    }
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    loadSeqRef.current += 1;
    const releaseLock = () => {
      if (actionLockRef.current === token) actionLockRef.current = null;
    };
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setAvatarBusy(true);
    setUploadStage(null);
    setAvatarError(null);
    let uploadedKey: string | null = null;
    let stage: "upload" | "save" = "upload";
    try {
      const key = await uploadAvatar(file, userId, { onStage: setUploadStage });
      setUploadStage(null);
      uploadedKey = key;
      // Upload succeeded: any failure from here is a save failure, even
      // if the DB client itself is unavailable.
      stage = "save";
      const db = getDb();
      if (!db) throw new Error("no_db");
      const { data, error } = await db
        .from("user_profiles")
        .update({ avatar_key: key })
        .eq("user_id", userId)
        .select("user_id");
      // PR #55/#57 pattern: session expiry can yield 0 rows with no error.
      // Re-read the profile as an oracle; there is no session check in the catch.
      if (error || !data || data.length === 0) {
        const reRead = await db
          .from("user_profiles")
          .select("user_id, avatar_key")
          .eq("user_id", userId)
          .maybeSingle();
        if (
          !reRead.error &&
          (reRead.data as { avatar_key?: string } | null)?.avatar_key === key
        ) {
          // Update committed but response was lost: keep the file.
          uploadedKey = null;
          if (!stale())
            setProfile((prev) => (prev ? { ...prev, avatar_key: key } : prev));
          return;
        }
        if (!reRead.error && !reRead.data) {
          // Keep PR #73's orphan cleanup on this early-return path too
          // (best-effort: it 401s/403s if the session really is gone).
          void deleteAvatarFile(key);
          if (!stale())
            setAvatarError("انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.");
          return;
        }
        // Only delete the upload when a successful re-read proves it is
        // unreferenced; an inconclusive oracle must not delete a live avatar.
        if (reRead.error) uploadedKey = null;
        throw new Error("save_failed");
      }
      if (!stale())
        setProfile((prev) => (prev ? { ...prev, avatar_key: key } : prev));
    } catch (caughtError: unknown) {
      // The upload succeeded but the profile save failed (0 rows / error):
      // the fresh avatar key is orphaned in S3 with no row referencing it
      // (PR #49 pattern for verification files). Best-effort only — if the
      // session expired the delete call 401s and the orphan stays, same
      // limitation as PR #49. Never delete when the upload itself failed
      // (uploadedKey stays null — nothing was uploaded).
      if (uploadedKey) void deleteAvatarFile(uploadedKey);
      // PR #92 pattern: /api/upload-url answers 401 (session gone) / 403
      // (account switched) and the helper throws upload_url_failed:<status>;
      // the bare upload message would lie that a retry can help.
      const err = caughtError as { message?: unknown } | null;
      const details =
        typeof err?.message === "string" ? err.message.toLowerCase() : "";
      if (!stale()) {
        if (stage === "upload" && /upload_url_failed:(401|403)/.test(details)) {
          setAvatarError(
            "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
          );
        } else {
          setAvatarError(
            stage === "upload"
              ? "مش قادرين نرفع الصورة دلوقتي. جرّب تاني."
              : "الصورة اترفعت بس ما اتحفظتش. جرّب تاني.",
          );
        }
      }
    } finally {
      releaseLock();
      if (!stale()) setAvatarBusy(false);
    }
  }

  const loadProfile = useCallback(async (silent = false): Promise<boolean> => {
      const seq = ++loadSeqRef.current;
      const epoch = identityEpochRef.current;
      const stale = () => seq !== loadSeqRef.current;
      // Silent (background) refresh mirrors vehicles #271 / subscription
      // card #267: never flash loading, surface load errors, redirect,
      // or commit over an in-flight action / open edit form.
      const silentBlocked = () =>
        silent &&
        (epoch !== identityEpochRef.current ||
          actionLockRef.current !== null ||
          editingRef.current);
      const commit = () => !stale() && !silentBlocked();
      const db = getDb();
      // Round 17: session first — a signed-in user with a cleared or stale
      // localStorage id used to be shown the "sign in first" screen.
      // Session-strict: no localStorage fallback — a stale stored id must
      // never resurrect an expired session (same pattern as /trips/mine + meetup).
      let liveUserId: string | null;
      try {
        liveUserId = await getLiveSessionUserId();
      } catch {
        if (!silent && !stale()) {
          setLoadError("حصلت مشكلة وإحنا بنحمّل البروفايل. جرّب تاني.");
          setLoading(false);
        }
        return false;
      }

      if (silent && (!db || !liveUserId)) return false;

      if (!db) {
        if (!commit()) return true;
        if (isBackendConfigured()) {
          setLoadError("حصلت مشكلة وإحنا بنحمّل البروفايل. جرّب تاني.");
          setLoading(false);
          return false;
        }
        const previewUserId = liveUserId ?? "preview-user";
        setPreview(true);
        setUserId(previewUserId);
        setProfile({ ...previewProfile, id: previewUserId });
        setLoading(false);
        return true;
      }

      if (!liveUserId) {
        if (!commit()) return true;
        setNeedsAuth(true);
        setLoading(false);
        return true;
      }

      if (!commit()) return true;
      setUserId(liveUserId);

      try {
        // Never trust the unscoped cached email: it can belong to the
        // previous account on this device. Live session only.
        const sessionUser = await getSessionUser();
        const emailFromSession = sessionUser?.email ?? null;
        if (emailFromSession && commit()) setSessionEmail(emailFromSession);
      } catch {
        // Email display falls back to the profile row.
      }

      try {
        const { data, error } = await db
          .from("user_profiles")
          .select("*")
          .eq("user_id", liveUserId)
          .maybeSingle();

        if (error) throw error;
        if (!commit()) return true;

        if (!data) {
          if (silent) return false;
          // Signed in but onboarding never finished (Taha, 2026-12-10:
          // dead-end error screen) — send them to complete their data.
          router.replace("/onboarding");
          return true;
        }

        setProfile(data as unknown as ProfileRow);
        const loadedProfile = data as unknown as ProfileRow;
        if (loadedProfile.driver_status === "verified") {
          const subscriptionResponse = await db
            .from("driver_subscriptions")
            .select("*")
            .eq("user_id", liveUserId)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(4);
          if (commit() && !subscriptionResponse.error) {
            const subscriptionRows = (subscriptionResponse.data ??
              []) as unknown as DriverSubscription[];
            const gate = driverGateSubscription(subscriptionRows);
            setDriverGateState(gate.state);
            setDriverSubscriptionActive(gate.state === "active");
            setDriverSubscriptionPendingProof(
              gate.state === "proof_pending",
            );
            setDriverSubscriptionCancelRequested(
              gate.state === "cancel_requested",
            );
          }
          const elig = await loadDriverEligibility(db, liveUserId);
          if (commit()) setDriverEligibility(elig);
        } else if (commit()) {
          setDriverSubscriptionActive(false);
          setDriverSubscriptionPendingProof(false);
          setDriverSubscriptionCancelRequested(false);
          setDriverGateState(null);
          setDriverEligibility(null);
        }

        const submissionResponse = await db
          .from("verification_submissions")
          .select("id,status,rejection_reason,expires_at,created_at")
          .eq("user_id", liveUserId)
          .eq("submission_type", "student_id")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(1);

        if (!commit()) return true;

        if (!submissionResponse.error) {
          const rows = (submissionResponse.data ??
            []) as unknown as SubmissionRow[];
          setLatestSubmission(rows[0] ?? null);
        }

        // Blocked users (backlog #2): Round 21 — names now resolve through
        // the list_my_blocks() SECURITY DEFINER function, so a blocked
        // driver_carpool creator with no surviving shared trip still shows
        // their real name. The old trip_participants-join path stays as a
        // fallback if the RPC is unavailable (e.g. pre-deploy window).
        const rpcBlocks = await db.rpc("list_my_blocks");
        if (!commit()) return true;

        if (!rpcBlocks.error && rpcBlocks.data) {
          setBlockListError(null);
          setBlockedUsers(
            (rpcBlocks.data as unknown as BlockedRow[]).map((row) => ({
              blocked_id: row.blocked_id,
              created_at: row.created_at ?? null,
              full_name: row.full_name ?? null,
            })),
          );
          return true;
        }

        const blocksResponse = await db
          .from("user_blocks")
          .select("blocked_id,created_at")
          .eq("blocker_id", liveUserId)
          .order("created_at", { ascending: false })
          .order("blocked_id", { ascending: false });

        if (!commit()) return true;

        if (blocksResponse.error) {
          if (!silent)
            setBlockListError("مقدرناش نحمّل قائمة المحظورين. حدّث الصفحة وجرّب تاني.");
        } else if (!blocksResponse.data?.length) {
          if (commit()) {
            setBlockListError(null);
            setBlockedUsers([]);
          }
        } else if (blocksResponse.data?.length) {
          const blockRows = blocksResponse.data as unknown as BlockedRow[];
          const blockedIds = blockRows
            .map((row) => row.blocked_id)
            .filter(Boolean);
          const names: Record<string, string> = {};
          if (blockedIds.length > 0) {
            const namesResponse = await db
              .from("trip_participants")
              .select("user_id, user_profiles(full_name)")
              .in("user_id", blockedIds);
            if (!namesResponse.error) {
              for (const row of (namesResponse.data ?? []) as Array<{
                user_id?: string;
                user_profiles?:
                  | { full_name?: string | null }
                  | Array<{ full_name?: string | null }>
                  | null;
              }>) {
                const prof = Array.isArray(row.user_profiles)
                  ? row.user_profiles[0]
                  : row.user_profiles;
                if (row.user_id && prof?.full_name) {
                  names[row.user_id] = prof.full_name;
                }
              }
            }
          }
          if (commit()) {
            setBlockListError(null);
            setBlockedUsers(
              blockRows.map((row) => ({
                ...row,
                full_name: names[row.blocked_id] ?? null,
              })),
            );
          }
        }
        return true;
      } catch {
        if (!silent && !stale()) {
          setLoadError("حصلت مشكلة وإحنا بنحمّل البروفايل. جرّب تاني.");
        }
        return stale();
      } finally {
        if (!silent && !stale()) setLoading(false);
      }
  }, [router]);

  useEffect(() => {
    void loadProfile();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [loadProfile, profileReloadKey]);

  // Admin-driven transitions must appear without a manual reload: the
  // pending copy promises «هنحدّث الحالة هنا», yet this page loaded
  // once — a student/driver who stayed here never saw approve/reject
  // (incl. rejection reason), driver tools unlock, or the subscription
  // flag flip. Mirror vehicles #271: visible-tab poll only while an
  // admin decision is pending, plus silent refresh on focus/visibility
  // return in any state.
  const awaitingAdmin =
    !preview &&
    userId !== null &&
    (profile?.student_status === "pending_review" ||
      profile?.driver_status === "pending_review" ||
      latestSubmission?.status === "pending" ||
      // A subscription proof/cancellation awaiting the admin must
      // also flip here without a manual reload (vehicles pattern);
      // a covering active subscription needs no poll.
      (driverSubscriptionActive !== true &&
        (driverSubscriptionPendingProof ||
          driverSubscriptionCancelRequested)));
  // Shared poller (#939): 10s poll while awaiting admin, focus/
  // visibility/online refresh in any state, failure backoff with
  // jitter, zero requests offline/hidden; skipped while loading,
  // an action, or the edit form owns the page.
  usePolling(() => loadProfile(true), {
    intervalMs: awaitingAdmin ? 10_000 : null,
    enabled: !preview && userId !== null,
    refreshOnFocus: true,
    canRun: () =>
      !loadingRef.current &&
      actionLockRef.current === null &&
      !editingRef.current,
  });

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    // Reset unconditionally (avatar pattern): state holds the File, and
    // identity invalidation clears that state without resetting this
    // input — a kept value would make re-picking the same file fire no
    // change event, leaving selectedFile null with no feedback.
    event.target.value = "";
    setUploadError(null);
    setUploadSuccess(null);

    if (file && file.size > 10 * 1024 * 1024) {
      setSelectedFile(null);
      setUploadError("الصورة كبيرة. اختار صورة ١٠ ميجا أو أقل.");
      return;
    }

    if (file && !isAllowedUploadFile(file, DOCUMENT_MIME_TYPES)) {
      setSelectedFile(null);
      setUploadError(
        "نوع الملف ده مش مدعوم. ارفع صورة JPG أو PNG أو WebP أو HEIC/HEIF، أو ملف PDF.",
      );
      return;
    }

    setSelectedFile(file);
  }

  // Oracle classifier for the submission-insert duplicate branch (PR #56
  // pattern): the branch matches ANY WRITE_CONFLICT, but RLS rejection on
  // session expiry folds into the same code. Re-read the pending row: a real
  // duplicate (two tabs racing the pre-check) returns it; expiry returns 0
  // rows under RLS (select_own_or_admin) — so split by the live session, read
  // only after this successful oracle round-trip (PR #52 rule). The profile
  // row must exist to reach this handler (guard: !profile returns early), so
  // an FK cause is unreachable here and same-id + no row is neutral.
  async function classifySubmissionInsertConflict(
    userId: string,
  ): Promise<string> {
    try {
      const db = getDb();
      if (!db)
        return "الصورة اترفعت، بس معرفناش نسجّل طلب التوثيق. جرّب تاني.";
      const oracle = await db
        .from("verification_submissions")
        .select("id")
        .eq("user_id", userId)
        .eq("submission_type", "student_id")
        .eq("status", "pending")
        .limit(1);
      if (oracle.error)
        return "الصورة اترفعت، بس معرفناش نسجّل طلب التوثيق. جرّب تاني.";
      if (oracle.data && oracle.data.length > 0)
        return "عندك طلب توثيق قيد المراجعة بالفعل. استنّى نتيجة المراجعة — ولو اترفض هتقدر تبعت طلب جديد.";
      const live = await getSessionUser();
      if (!live || live.id !== userId)
        return "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.";
      return "الصورة اترفعت، بس معرفناش نسجّل طلب التوثيق. جرّب تاني.";
    } catch {
      return "الصورة اترفعت، بس معرفناش نسجّل طلب التوثيق. جرّب تاني.";
    }
  }

  async function handleStudentVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedFile || !userId || !profile) {
      setUploadError("صوّر أو اختار صورة بطاقة الجامعة الأول.");
      return;
    }

    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    loadSeqRef.current += 1;
    const releaseLock = () => {
      if (actionLockRef.current === token) actionLockRef.current = null;
    };
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setUploading(true);
    setUploadStage(null);
    setUploadError(null);
    setUploadSuccess(null);

    // Random suffix: two concurrent same-millisecond uploads must never
    // share a key, or an orphan cleanup could delete the other's live file.
    // Provisional key: a PNG encode-fallback upload lands under a
    // truthful .png key instead — record/clean up the actual key.
    let objectKey = verificationObjectKey(userId, "student_id", selectedFile);

    // يتتبع مرحلة الفشل حتى لا تكذب رسالة الخطأ: «الصورة نفسها مش اترفعت»
    // صحيحة فقط لو فشل الرفع نفسه، لا بعد نجاحه.
    let stage: "upload" | "insert" | "profile" = "upload";

    try {
      const db = getDb();
      let storedStatus: string | null = null;

      if (db) {
        // Taha's rule (2026-12-10): one ACTIVE verification request per
        // person — a second is possible only after the admin rejects the
        // first. Pre-check before uploading the file (the DB partial
        // unique index is the backstop; its 23505 is mapped below).
        const { data: pendingRows } = await db
          .from("verification_submissions")
          .select("id")
          .eq("user_id", userId)
          .eq("submission_type", "student_id")
          .eq("status", "pending")
          .limit(1);

        if (pendingRows && pendingRows.length > 0) {
          if (!stale())
            setUploadError(
              "عندك طلب توثيق قيد المراجعة بالفعل. استنّى نتيجة المراجعة — ولو اترفض هتقدر تبعت طلب جديد.",
            );
          return;
        }

        const uploaded = await uploadVerificationFile(selectedFile, objectKey, {
          onStage: setUploadStage,
          onActualKey: (key) => { objectKey = key; },
        });
        objectKey = uploaded.key;
        setUploadStage(null);
        stage = "insert";
        const { error: submissionError } = await db
          .from("verification_submissions")
          .insert({
            user_id: userId,
            submission_type: "student_id",
            s3_object_key: objectKey,
            extracted_metadata: {
              original_file_name: selectedFile.name,
              mime_type: uploaded.mimeType,
              size_bytes: uploaded.sizeBytes,
            },
            status: "pending",
          });

        if (submissionError) {
          // The insert error may be a lost response AFTER the row landed
          // (a fetch rejection resolves with {error, data: null, status: 0}
          // — PR #96 finding), not a failed insert. Deleting the file
          // unconditionally would orphan a LIVE submission row: the admin
          // queue would hold a pending request whose ID image is gone
          // («عرض المستند» presigns a URL without an existence check, so it
          // 404s), the request could never be approved, and the user could
          // not re-upload (the pre-check + the one-pending index block a
          // second pending request). Oracle first (PR #56 pattern): a row
          // whose s3_object_key matches this attempt's key proves THIS
          // attempt's row landed — keys are random per attempt, so another
          // tab's row can never match. If it landed, keep the file and fall
          // through to the status flip below (its 0-row check still guards
          // the outcome); otherwise the insert really failed and the file
          // is orphaned. (Gemini Q1a FALSE: the duplicate branch's old
          // delete-before-oracle was safe — entering it proves the server
          // rejected the insert — but this oracle gates that delete too,
          // so no delete here runs before the oracle anymore.)
          const oracle = await db
            .from("verification_submissions")
            .select("id, s3_object_key")
            .eq("user_id", userId)
            .eq("submission_type", "student_id")
            .eq("status", "pending")
            .limit(1);
          const oracleFailed = Boolean(oracle.error);
          const landedRow =
            !oracle.error &&
            Array.isArray(oracle.data) &&
            oracle.data.some(
              (row) =>
                (row as { s3_object_key?: unknown }).s3_object_key ===
                objectKey,
            );
          if (!landedRow) {
            // The Data API surfaces the unique-index violation as
            // WRITE_CONFLICT (no SQLSTATE), so match code + message.
            const subErr = submissionError as { code?: string; message?: string };
            if (
              subErr.code === "23505" ||
              subErr.code === "WRITE_CONFLICT" ||
              /duplicate|unique|conflict/i.test(subErr.message ?? "")
            ) {
              // The oracle proved no submission row references this new key,
              // so the just-uploaded file is orphaned — clean it up
              // best-effort.
              void deleteVerificationFile(objectKey);
              const conflictMessage =
                await classifySubmissionInsertConflict(userId);
              if (!stale()) setUploadError(conflictMessage);
              return;
            }
            if (oracleFailed) {
              // Inconclusive: insert may have landed; deleting the file
              // would orphan a live pending submission. Keep it.
              if (!stale())
                setUploadError(
                  "مش متأكدين الطلب اتسجل ولا لأ. حدّث الصفحة قبل ما ترفع تاني.",
                );
              return;
            }
            throw submissionError;
          }
          // Submission landed; fall through to the profile flip below.
        }

        stage = "profile";
        const { data: profileData, error: profileError } = await db
          .from("user_profiles")
          .update({ student_status: "pending_review" })
          .eq("user_id", userId)
          .select("user_id, student_status");

        if (profileError) throw profileError;
        if (!profileData || profileData.length === 0) {
          if (!stale())
            setUploadError("الطلب اتسجل، بس حالة التوثيق ما اتحدّثتش. حدّث الصفحة ولو الحالة ما اتغيّرتش بلّغ عن مشكلة من صفحة الأمان.");
          return;
        }
        storedStatus = profileData[0]?.student_status ?? null;
      }

      const now = new Date().toISOString();

      if (stale()) return;
      setProfile((current) =>
        current
          ? {
              ...current,
              student_status:
                db && storedStatus !== "pending_review"
                  ? storedStatus
                  : "pending_review",
            }
          : current,
      );
      setLatestSubmission({
        id: db ? "submitted" : "preview-submission",
        status: "pending",
        created_at: now,
      });
      setGeneratedObjectKey(objectKey);
      setSelectedFile(null);

      if (fileInputRef.current) fileInputRef.current.value = "";

      // storedStatus is the DB-returned status after the flip: the guard
      // (20261210110000) reverts the flip to OLD when OLD is not
      // unverified/pending_review/rejected, so a non-pending_review
      // storedStatus can only be "verified"/"suspended" — the old wording
      // claiming the user was still rejected was false in every case it
      // could fire. The request itself IS recorded, so one honest wording
      // covers both.
      setUploadSuccess(
        !db
          ? "الفلو اتجرب بنجاح في وضع المعاينة؛ مفيش ملف اترفع أو طلب حقيقي اتسجل."
          : "طلب التوثيق اتسجل وهنراجعه. هتلاقي الحالة هنا أول ما تتغيّر.",
      );
    } catch (caughtError: unknown) {
      const err = caughtError as { code?: unknown; message?: unknown } | null;
      const details =
        typeof err?.message === "string" ? err.message.toLowerCase() : "";
      if (stage === "upload") {
        if (!stale()) {
          if (/upload_url_failed:(401|403)/.test(details)) {
            setUploadError(
              "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            );
          } else {
            setUploadError(
              "معرفناش نسجّل طلب التوثيق دلوقتي. الصورة نفسها مش اترفعت؛ جرّب تاني.",
            );
          }
        }
      } else if (stage === "insert") {
        // The oracle in the submissionError branch already proved no
        // submission row references this key (or the oracle itself failed —
        // PR #135 precedent keeps the current behaviour then), so the
        // just-uploaded file is orphaned — clean it up best-effort (never
        // on profile-stage: the row exists there).
        void deleteVerificationFile(objectKey);
        if (!stale())
          setUploadError(
            "الصورة اترفعت، بس معرفناش نسجّل طلب التوثيق. جرّب تاني.",
          );
      } else if (!stale()) {
        setUploadError(
          "الطلب اتسجل، بس حالة التوثيق ما اتحدّثتش. حدّث الصفحة ولو الحالة ما اتغيّرتش بلّغ عن مشكلة من صفحة الأمان.",
        );
      }
    } finally {
      releaseLock();
      if (!stale()) setUploading(false);
    }
  }

  async function logout() {
    // REAL sign-out (bug found by Taha, 2026-12-10: «بعمل تسجيل خروج
    // والاقيه معملش»): the old handler only cleared localStorage and
    // navigated — the Better Auth session cookie stayed alive, so the
    // app still resolved the user as signed in everywhere. Terminate the
    // session first, then clear local state, then HARD-navigate so every
    // mounted shell component (BottomNav/HeaderNav role state) re-resolves
    // as guest instead of holding the stale role.
    // Stop this device receiving this account's pushes after sign-out
    // (must run while the session is alive for RLS). Release confirms
    // + retries internally and falls back to revoking the endpoint;
    // if even that is unconfirmed, sign-out still proceeds but the
    // failure is surfaced on /auth instead of swallowed.
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    loadSeqRef.current += 1;
    setLoggingOut(true);
    const epoch = identityEpochRef.current;
    let pushReleaseConfirmed = false;
    try {
      pushReleaseConfirmed = await releasePushSubscription();
    } catch {
      pushReleaseConfirmed = false;
    }
    // Account switched in another tab while releasing pushes: the live
    // session is now a different account — signing out here would sign
    // THEM out and navigate away from their reloaded profile.
    if (epoch !== identityEpochRef.current) {
      // Aborted before navigation: release so the new account's profile
      // is not locked forever. On the normal path the lock stays held
      // across the hard navigation below.
      if (actionLockRef.current === token) actionLockRef.current = null;
      setLoggingOut(false);
      return;
    }
    try {
      await getAuth()?.signOut();
    } catch {
      // If the network call fails we still clear local state; the next
      // session check will show the truth instead of a fake sign-out.
    }
    try {
      window.localStorage.removeItem("fareshare_user_id");
      window.localStorage.removeItem("fareshare_campus_id");
      window.localStorage.removeItem("fareshare_user_email");
      window.localStorage.removeItem("fareshare_auth_redirect");
      window.localStorage.removeItem("fareshare_preview_trip");
      window.localStorage.removeItem("fareshare_preview_intent");
      window.localStorage.removeItem("fareshare_preview");
      // #1352: TripLiveTracking's cross-tab keys embed the
      // tripId in the key name (fs-tracking-owner-<tripId> /
      // fs-tracking-stop-<tripId>); sweep both prefixes so
      // they do not outlive sign-out on a shared device.
      // Collect first: removing while iterating by index
      // skips keys.
      const trackingKeys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (
          key?.startsWith("fs-tracking-owner-") ||
          key?.startsWith("fs-tracking-stop-")
        ) {
          trackingKeys.push(key);
        }
      }
      for (const key of trackingKeys) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Best-effort hint cleanup: blocked storage must not stop the
      // hard navigation below after the session is already terminated.
    }
    try {
      // #1333: the commute draft (home destination) lives in
      // sessionStorage; purge it so the next account on this tab
      // never sees it pre-filled. Separate try: one storage failing
      // must not skip the other. #1343: same for fs-scroll-positions,
      // whose route keys carry trip IDs; the event also clears
      // SmoothScroll's in-memory map so it cannot re-persist them.
      window.dispatchEvent(new Event("fareshare:purge-scroll-positions"));
      window.sessionStorage.removeItem("fareshare_commute_draft");
      window.sessionStorage.removeItem("fs-scroll-positions");
    } catch {
      // Best-effort draft cleanup, same discipline as above.
    }
    window.location.assign(
      pushReleaseConfirmed ? "/auth" : "/auth?error=push_release_failed",
    );
  }

type UnblockZeroRowOutcome = "already-removed" | "session";

// Pure classifier for the handleUnblock 0-row branch (oracle pattern,
// PRs #55/#56/#57): a guarded delete returns 0 rows with no error both
// when the block was genuinely removed already (another tab/device) AND
// when the RLS USING clause failed because the session expired / the
// account switched after mount. The oracle re-read distinguishes them
// only together with the live session (PR #56 pattern): both cases return
// 0 rows from the oracle SELECT (anon cannot read the row either), so a
// missing row + a live session that is null/different from the mount-time
// id means the session is gone, while a missing row + the same live id
// means the row is genuinely gone.
function classifyUnblockZeroRows(args: {
  oracleReadFailed: boolean;
  oracleRowExists: boolean;
  liveSessionUserId: string | null;
  mountUserId: string | null;
}): UnblockZeroRowOutcome {
  if (args.oracleReadFailed || args.oracleRowExists) return "already-removed";
  if (
    args.liveSessionUserId != null &&
    args.liveSessionUserId === args.mountUserId
  ) {
    return "already-removed";
  }
  return "session";
}

  async function handleUnblock(blockedId: string) {
    const db = getDb();
    if (!db || !userId || unblockPendingId || actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    loadSeqRef.current += 1;
    try {
      await unblockLocked(blockedId, db);
    } finally {
      if (actionLockRef.current === token) actionLockRef.current = null;
    }
  }

  async function unblockLocked(blockedId: string, db: NonNullable<ReturnType<typeof getDb>>) {
      const epoch = identityEpochRef.current;
      const stale = () => epoch !== identityEpochRef.current;
      setUnblockPendingId(blockedId);
      setBlockListError(null);
      const { data, error } = await db
        .from("user_blocks")
        .delete()
        .eq("blocker_id", userId)
        .eq("blocked_id", blockedId)
        .select("blocker_id");
      if (error) {
        if (!stale()) setBlockListError("معرفناش نلغي الحظر دلوقتي. جرّب تاني.");
      } else if (!data || data.length === 0) {
        // PostgREST delete returns no error on 0 rows: that happens both
        // when the block was genuinely removed already (another tab/device)
        // AND when the RLS USING clause failed — session expired / account
        // switched after mount, so current_auth_user_id() is NULL / not the
        // blocker. The old branch always claimed "already removed", which
        // lies in the second case: the block is still active and refresh
        // cannot fix it until re-sign-in. Re-read the row (blocker_id only)
        // as the oracle (PR #55/#56/#57 pattern): the oracle round-trip
        // proves the network works, so the live-session split afterwards is
        // safe (never a bare session check in the catch). No needsAuth flip:
        // the needsAuth screen renders editError, not blockListError.
        let oracleRowExists = true;
        let oracleReadFailed = false;
        try {
          const { data: oracleRows, error: oracleError } = await db
            .from("user_blocks")
            .select("blocker_id")
            .eq("blocker_id", userId)
            .eq("blocked_id", blockedId)
            .limit(1);
          if (oracleError) throw oracleError;
          oracleRowExists = (oracleRows ?? []).length > 0;
        } catch {
          oracleReadFailed = true;
        }
        let outcome: UnblockZeroRowOutcome;
        if (oracleReadFailed || oracleRowExists) {
          outcome = "already-removed";
        } else {
          const liveSessionUserId = await getLiveSessionUserId();
          outcome = classifyUnblockZeroRows({
            oracleReadFailed,
            oracleRowExists,
            liveSessionUserId,
            mountUserId: userId,
          });
        }
        if (!stale()) {
          if (outcome === "session") {
            setBlockListError(
              "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            );
          } else {
            setBlockListError("الحظر ده اتلغى قبل كده أو اتغيّر. حدّث الصفحة.");
          }
        }
      } else if (!stale()) {
        setBlockedUsers((current) =>
          current.filter((row) => row.blocked_id !== blockedId),
        );
      }
      if (!stale()) setUnblockPendingId(null);  }

  if (loading) {
    return (
      <main
        dir="rtl"
        aria-labelledby="profile-heading"
        className="min-h-full bg-[var(--fs-bg)] text-[15px] leading-relaxed text-[var(--fs-text)]"
      >
        <div className="mx-auto max-w-[430px] px-5 pb-28 pt-6">
          <h1 id="profile-heading" className="mb-5 text-[26px] font-bold leading-[1.35]">حسابك</h1>
          <div role="status" aria-busy="true" aria-label="بنحمّل حسابك" className="space-y-4">
            <div className="fs-skel h-44 rounded-[20px]" />
            <div className="fs-skel h-32 rounded-[20px]" />
            <div className="fs-skel h-64 rounded-[20px]" />
          </div>
        </div>
      </main>
    );
  }

  if (needsAuth) {
    return (
      <main
        dir="rtl"
        className="min-h-full bg-[var(--fs-bg)] text-[15px] leading-relaxed text-[var(--fs-text)]"
      >
        <div className="mx-auto max-w-[430px] px-5 pb-28 pt-6">
          {editError ? (
            <p role="alert" className="mb-4 rounded-2xl border border-[var(--fs-danger)] bg-[var(--fs-surface-1,var(--fs-surface))] p-4 font-semibold text-[var(--fs-danger)]">
              {editError}
            </p>
          ) : null}
          <FsGuestGate
            icon={User}
            title="حسابك في فير شير"
            sub="سجّل دخول عشان تتابع رحلاتك وتتحكم في بياناتك — بحساب Google الجامعي @hu.edu.eg ممكن التفعيل يبقى فوري بعد تأكيد الاسم واختيار الكلية والنوع (لو مفيش إيقاف أو تقييد سابق)، أو بإيميل الجامعة وكلمة سر مع مراجعة يدوية لصورة الكارنيه قبل ما يبقى الحجز متاح."
            ctaLabel="تسجيل الدخول"
            ctaHref="/auth?mode=signin&redirect=/profile"
            previewTitle="ليه تسجّل في فير شير؟"
            rows={[
              {
                icon: GraduationCap,
                title: "مجتمع جامعي موثّق",
                sub: "الحجز للطلبة الموثّقين بس، ونشر الرحلات بيحتاج توثيق الطالب والسوّاق والعربية واشتراك شهري مفعّل.",
              },
              {
                icon: ShieldCheck,
                title: "خصوصية رقمك",
                sub: "رقم موبايلك مش بيظهر لباقي الطلبة (الإدارة بس بتشوفه) — التنسيق من شات الرحلة ونقطة التجمع في اللوبي.",
              },
              {
                icon: SlidersHorizontal,
                title: "تحكم في بياناتك",
                sub: "تقدر تعدّل كليتك ورقم موبايلك وصورتك من حسابك (الاسم والإيميل الجامعي ثابتين عشان التوثيق)، وتقدر تبعت طلب حذف أو تصدير بياناتك — الطلب بيتراجع وبيتنفذ يدويًا، مش تلقائيًا.",
              },
            ]}
          />
        </div>
      </main>
    );
  }

  if (loadError || !profile) {
    return (
      <main
        dir="rtl"
        className="min-h-full bg-[var(--fs-bg)] text-[15px] leading-relaxed text-[var(--fs-text)]"
      >
        <div className="mx-auto max-w-[430px] px-5 pb-28 pt-6">
          <section aria-labelledby="profile-error-heading" className="rounded-[20px] border border-[var(--fs-border-subtle,var(--fs-border))] bg-[var(--fs-surface-1,var(--fs-surface))] p-6 text-center shadow-[var(--fs-shadow-card)]">
            <h1 id="profile-error-heading" className="mb-2 text-xl font-extrabold">مش قادرين نعرض البروفايل</h1>
            <p className="mb-5 text-[var(--fs-text-muted)]">
              {loadError ?? "مفيش بيانات متاحة دلوقتي."}
            </p>
            <button
              type="button"
              onClick={() => {
                // In-place retry via the existing reload key instead of a
                // full window reload (which re-fetches every chunk and can
                // hit the stale-bundle failure). loadProfile's foreground
                // path never clears loadError on success, so clear it here
                // or a successful retry would stay on this error screen;
                // setLoading(true) shows the skeleton while it re-runs.
                setLoadError(null);
                setLoading(true);
                setProfileReloadKey((key) => key + 1);
              }}
              className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              جرّب تاني
            </button>
          </section>
        </div>
      </main>
    );
  }

  const openEditor = () => {
    setEditFaculty(profile?.faculty ?? "");
    setEditPhone(profile?.phone_e164 ?? "");
    setEditError(null);
    setEditing(true);
  };

  const saveProfileEdits = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!userId) return;
    const cleanFaculty = editFaculty.trim();
    if (!cleanFaculty) {
      setEditError("الكلية مطلوبة — اختار كليتك قبل الحفظ.");
      return;
    }
    // Phone is optional (Taha, 2026-12-10) and private: profile rows are
    // own-or-admin under RLS and no RPC/embed exposes phone_e164, so boys
    // can never see girls' numbers anywhere in the app.
    // Arabic keyboards type ٠١٠… — normalize before validating, or a
    // correct number is falsely rejected as invalid.
    const compactPhone = normalizeDigits(editPhone.trim()).replace(/[\s()-]/g, "");
    let normalizedPhone: string | null = null;
    if (compactPhone) {
      const localPhone = compactPhone.startsWith("+20")
        ? compactPhone.slice(3)
        : compactPhone;
      normalizedPhone = `+20${localPhone.replace(/^0/, "")}`;
      if (!/^\+201[0-9]{9}$/.test(normalizedPhone)) {
        setEditError("اكتب رقم موبايل مصري صحيح (١١ رقم يبدأ بـ 01، أو بصيغة +20) أو سيبه فاضي.");
        return;
      }
    }
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    loadSeqRef.current += 1;
    const releaseLock = () => {
      if (actionLockRef.current === token) actionLockRef.current = null;
    };
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;
    setSavingEdit(true);
    setEditError(null);
    try {
      const db = getDb();
      if (!db) throw new Error("preview");
      const updates = { faculty: cleanFaculty, phone_e164: normalizedPhone };
      const { data, error } = await db
        .from("user_profiles")
        .update(updates)
        .eq("user_id", userId)
        .select("user_id");
      if (error) throw error;
      if (!data || data.length === 0) {
        // Oracle (PR #55 pattern): the select policy has the same
        // user_id = current_auth_user_id() condition, so an unreadable row
        // means the session expired or the account changed (profile rows
        // are never deleted). No session check in the catch: getSessionUser()
        // returns null on any error, including network errors.
        const reRead = await db
          .from("user_profiles")
          .select("user_id")
          .eq("user_id", userId)
          .maybeSingle();
        if (!reRead.error && !reRead.data) {
          if (!stale()) {
            setEditError(
              "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            );
            setEditing(false);
            setNeedsAuth(true);
          }
          return;
        }
        throw new Error("Profile update matched no rows");
      }
      if (!stale()) {
        setProfile((prev) => (prev ? { ...prev, ...updates } : prev));
        setEditing(false);
        toast.success("بياناتك اتحدّثت");
      }
    } catch (err) {
      if (!stale()) {
        const code = (err as { code?: string } | null)?.code;
        const message = (err as { message?: string } | null)?.message ?? "";
        setEditError(
          code === "23505" ||
            (code === "WRITE_CONFLICT" && /phone/i.test(message))
            ? "الرقم ده متسجل على حساب تاني. اكتب رقم غيره أو سيب الخانة فاضية."
            : "معرفناش نحدّث البيانات دلوقتي. جرّب تاني.",
        );
      }
    } finally {
      releaseLock();
      if (!stale()) setSavingEdit(false);
    }
  };

  const anyBusy =
    avatarBusy ||
    uploading ||
    savingEdit ||
    unblockPendingId !== null ||
    loggingOut;
  const displayName =
    profile.full_name ?? profile.name ?? "طالب في FareShare";
  const profileEmail =
    profile.university_email ?? sessionEmail ?? profile.email ?? null;
  const studentStatus = studentStatusMeta(profile.student_status);
  const driverStatus = driverStatusMeta(profile.driver_status);
  const isAdmin = profile.role_flags?.includes("admin") ?? false;
  // A pending submission is the source of truth for "already applied":
  // if the profile status flip failed after the submission landed
  // (student_status still unverified/rejected), showing the upload form
  // again only loops the user into the one-pending pre-check error.
  const hasPendingSubmission = latestSubmission?.status === "pending";
  const showStudentUpload =
    (profile.student_status === "unverified" ||
      profile.student_status === "rejected" ||
      profile.student_status === "expired") &&
    !hasPendingSubmission;

  const cardCls =
    "mb-4 rounded-[20px] border border-[var(--fs-border-subtle,var(--fs-border))] bg-[var(--fs-surface-1,var(--fs-surface))] p-5 shadow-[var(--fs-shadow-card)]";
  const rowCls =
    "tap flex min-h-[56px] w-full items-center gap-3 px-1 py-2 text-start text-[15px] font-semibold text-[var(--fs-text)] transition active:scale-[0.99] disabled:opacity-60";
  const rowIconCls =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-surface-2,var(--fs-surface-alt))] text-[var(--fs-text-muted)]";

  return (
    <main
      dir="rtl"
      aria-labelledby="profile-heading"
      className="min-h-full bg-[var(--fs-bg)] text-[15px] leading-relaxed text-[var(--fs-text)]"
    >
      <div className="mx-auto max-w-[430px] px-5 pb-32 pt-6">
        <h1 id="profile-heading" className="mb-5 text-[26px] font-bold leading-[1.35]">حسابك</h1>

        {preview ? (
          <p
            role="note"
            className="mb-4 rounded-2xl bg-[var(--fs-orange-soft)] p-4 text-[14px] font-medium text-[var(--fs-brand-text)]"
          >
            وضع المعاينة: البيانات اللي تحت دي تجريبية ومش حسابك الحقيقي،
            وأي تعديل هنا مش هيتحفظ.
          </p>
        ) : null}

        {/* Identity */}
        <section className={`fs-rise ${cardCls}`} aria-labelledby="profile-identity-heading">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              disabled={anyBusy}
              aria-busy={avatarBusy}
              aria-label={avatarBusy ? (uploadStage === "compressing" ? "بنضغط صورة البروفايل" : "بنرفع صورة البروفايل") : anyBusy ? "صورة البروفايل (استنّى العملية الحالية تخلص)" : avatarUrl ? "غيّر صورة البروفايل" : "حط صورة بروفايل (اختياري)"}
              className="tap relative flex h-[68px] w-[68px] shrink-0 items-center justify-center overflow-visible rounded-2xl bg-[var(--fs-orange-soft)] text-[28px] font-bold text-[var(--fs-brand-text)] disabled:opacity-60"
            >
              <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-2xl">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl} alt="" decoding="async" className="h-full w-full object-cover" />
                ) : (
                  nameInitial(displayName, "ف")
                )}
              </span>
              <span
                aria-hidden="true"
                className="absolute -bottom-1.5 -left-1.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-[var(--fs-surface-1,var(--fs-surface))] bg-[var(--fs-brand)] text-[var(--fs-on-brand)]"
              >
                <Camera className="h-3.5 w-3.5" strokeWidth={2.4} />
              </span>
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept={AVATAR_ACCEPT}
              className="hidden"
              onChange={handleAvatarChange}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="profile-identity-heading" dir="auto" title={displayName} className="truncate text-[19px] font-bold leading-[1.4]">{displayName}</h2>
                {isAdmin && <span className="fs-pill fs-pill-mute">أدمن</span>}
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--fs-text-muted)]">
                <GraduationCap className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                {profile.faculty
                  ? `${profile.faculty === "علاج" ? "علاج طبيعي" : profile.faculty} · جامعة هليوبوليس`
                  : "الكلية مش مضافة"}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <span className={studentStatus.className}>
                  {profile.student_status === "verified" ? (
                    <BadgeCheck className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                  ) : null}
                  {studentStatus.label}
                </span>
                <span className={driverStatus.className}>{driverStatus.label}</span>
              </div>
            </div>
          </div>
          {avatarError ? (
            <p role="alert" className="mt-3 text-sm font-medium text-[var(--fs-danger)]">
              {avatarError}
            </p>
          ) : null}

          <dl className="mt-5 divide-y divide-[var(--fs-border-subtle,var(--fs-border))] border-t border-[var(--fs-border-subtle,var(--fs-border))]">
            <div className="flex items-center gap-3 py-3.5">
              <span className={rowIconCls}>
                <Mail className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <dt className="text-[12.5px] font-medium text-[var(--fs-text-muted)]">{profile.university_email ? "الإيميل الجامعي" : "الإيميل"}</dt>
                <dd
                  dir={profileEmail ? "ltr" : undefined}
                  title={profileEmail ?? undefined}
                  className="truncate text-right text-[14px] font-semibold leading-6"
                >
                  {profileEmail ?? "مش مضاف"}
                </dd>
              </div>
            </div>
            <div className="flex items-center gap-3 py-3.5">
              <span className={rowIconCls}>
                <Phone className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <dt className="text-[12.5px] font-medium text-[var(--fs-text-muted)]">
                  رقم الموبايل (اختياري وخاص، مش بيظهر لباقي الطلبة — الإدارة بس بتشوفه)
                </dt>
                <dd dir={profile.phone_e164 ? "ltr" : undefined} className="text-right text-[14px] font-semibold leading-6">
                  {profile.phone_e164 ?? "مش مضاف"}
                </dd>
              </div>
            </div>
          </dl>
        </section>

        {/* Your car + subscription (one car, subscription-only, no commission).
            Round 11 (Gemini): while the student account itself is not
            verified, the توثيق الطالب card below is the one job — no
            driver recruitment card contradicting the account state. */}
        {profile.student_status !== "verified" &&
        profile.driver_status !== "verified" &&
        profile.driver_status !== "pending_review" ? null : profile.driver_status === "verified" ? (
          <section className={cardCls} aria-labelledby={driverSectionTitleId}>
            <h2 id={driverSectionTitleId} className="mb-1 flex items-center gap-2 text-[17px] font-bold">
              <Car className="h-5 w-5 text-[var(--fs-brand-text)]" strokeWidth={2.2} aria-hidden="true" />
              عربيتك والاشتراك
            </h2>
            <p className="mb-4 text-[14px] leading-[1.65] text-[var(--fs-text-muted)]">
              {driverSubscriptionActive === true
                ? "اشتراكك الشهري شغال — ونشر الرحلات بيحتاج كمان توثيق الطالب والعربية يكونوا ساريين."
                : driverSubscriptionCancelRequested
                  ? "طلب إلغاء اشتراكك قيد المراجعة — الاسترداد بالنسبة والتناسب عن باقي الشهر بما فيه يوم الإلغاء (والشهر الجاي المدفوع مقدمًا بيرجع كامل) على إنستاباي، والاشتراك من جديد بيفتح بعد ما الاسترداد يخلص."
                  : driverGateState === "future_active"
                    ? "اشتراك الشهر الجاي مدفوع ومتأكد، وهيشتغل تلقائي من أول الشهر. الشهر الحالي لسه مش مدفوع."
                    : driverGateState === "future_proof_pending"
                      ? "إثبات تجديد الشهر الجاي بيتراجع — ده مش هيشغّل الشهر الحالي."
                      : driverSubscriptionPendingProof
                        ? "إثبات دفعك قيد المراجعة — متدفعش تاني لنفس الشهر. الاشتراك بيشتغل بعد ما الإدارة تأكد الاستلام، ونشر الرحلات بيحتاج كمان توثيق الطالب والعربية."
                    : driverSubscriptionActive === false &&
                        !driverPublishable(driverEligibility)
                      ? driverEligibility && !driverEligibility.studentVerified
                        ? "بياناتك كسواق اتوثّقت، بس لازم توثّق كارنيه الجامعة الأول قبل ما تقدر توثّق عربيتك أو تفعّل الاشتراك."
                        : driverEligibility?.vehicleStatus === null
                          ? "بياناتك كسواق اتوثّقت، بس لسه مفيش عربية متسجلة. ضيف عربيتك عشان تتوثّق وتقدر تفعّل اشتراك السواق."
                          : driverEligibility?.vehicleStatus === "rejected"
                            ? "بياناتك كسواق اتوثّقت، بس توثيق عربيتك اترفض. عدّل بيانات العربية عشان تقدر تفعّل الاشتراك."
                            : driverEligibility?.vehicleStatus === "pending" ||
                              driverEligibility?.vehicleStatus ===
                                "pending_review"
                            ? "بياناتك كسواق اتوثّقت، وعربيتك قيد المراجعة حالياً. أول ما تتوثّق هيفتحلك دفع الاشتراك."
                            : "بياناتك كسواق اتوثّقت، بس عربيتك لسه مش موثّقة. راجع حالة العربية عشان تعرف الخطوة الجاية قبل تفعيل الاشتراك."
                      : driverSubscriptionActive === false &&
                          driverEligibility
                        ? "عربيتك موثّقة، بس اشتراك السواق مش مفعّل. فعّله بـ ٢٠٠ جنيه للشهر الميلادي عشان تنشر رحلاتك وتاخد الأجرة كلها كاش — من غير أي عمولة."
                        : "راجع عربيتك وحالة اشتراكك من هنا."}
            </p>
            <Link
              href={
                driverSubscriptionActive !== true &&
                (driverSubscriptionCancelRequested ||
                  driverSubscriptionPendingProof ||
                  driverGateState === "future_active" ||
                  driverGateState === "future_proof_pending")
                  ? "/driver/subscription"
                  : driverSubscriptionActive === false &&
                      driverEligibility &&
                      !driverEligibility.studentVerified
                    ? "#student-verification"
                    : driverSubscriptionActive === false &&
                        driverEligibility &&
                        driverPublishable(driverEligibility)
                      ? "/driver/subscription"
                      : "/driver/vehicles"
              }
              className={`tap flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-bold transition active:scale-[0.985] ${
                driverSubscriptionActive === false
                  ? "bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]"
                  : "border border-[var(--fs-border-strong,var(--fs-border))] bg-[var(--fs-surface-2,var(--fs-surface-alt))] text-[var(--fs-text)]"
              }`}
            >
              <Car className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              {driverSubscriptionActive !== true &&
              (driverSubscriptionCancelRequested ||
                driverSubscriptionPendingProof ||
                driverGateState === "future_active" ||
                driverGateState === "future_proof_pending")
                ? "شوف حالة الاشتراك"
                : driverSubscriptionActive === false &&
                    !driverPublishable(driverEligibility)
                  ? driverEligibility && !driverEligibility.studentVerified
                    ? "توثيق الكارنيه"
                    : driverEligibility?.vehicleStatus === null
                      ? "إضافة عربية"
                      : driverEligibility?.vehicleStatus === "rejected"
                        ? "تعديل العربية"
                        : "حالة العربية"
                  : driverSubscriptionActive === false && driverEligibility
                    ? "تفعيل اشتراك الشهر (٢٠٠ ج)"
                    : "إدارة العربية والاشتراك"}
            </Link>
          </section>
        ) : profile.driver_status === "pending_review" ? (
          <section className={cardCls} aria-labelledby={driverSectionTitleId}>
            <h2 id={driverSectionTitleId} className="mb-1 flex items-center gap-2 text-[17px] font-bold">
              <Car className="h-5 w-5 text-[var(--fs-brand-text)]" strokeWidth={2.2} aria-hidden="true" />
              عربيتك والاشتراك
            </h2>
            <p className="text-[14px] leading-[1.65] text-[var(--fs-text-muted)]">
              طلب التسجيل كسائق قيد المراجعة — استلمنا بيانات عربيتك ورخصتك.
              لو اتقبل الطلب هتظهر لك الخطوة الجاية هنا، ولو اترفض
              هنقول لك إيه اللي محتاج يتعدّل.
            </p>
          </section>
        ) : (
          <section className={cardCls} aria-labelledby={driverSectionTitleId}>
            <h2 id={driverSectionTitleId} className="mb-1 flex items-center gap-2 text-[17px] font-bold">
              <Car className="h-5 w-5 text-[var(--fs-brand-text)]" strokeWidth={2.2} aria-hidden="true" />
              {profile.driver_status === "rejected"
                ? "طلب التسجيل كسوّاق اترفض"
                : profile.driver_status === "suspended"
                  ? "حسابك كسوّاق موقوف"
                  : profile.driver_status === "inactive"
                    ? "حسابك كسوّاق غير نشط"
                    : "عندك عربية؟"}
            </h2>
            <p className="mb-4 text-[14px] leading-[1.65] text-[var(--fs-text-muted)]">
              {profile.driver_status === "rejected"
                ? "راجع بياناتك كسوّاق وعدّل اللي محتاج يتظبط، وبعدين ابعت طلب تسجيل جديد."
                : profile.driver_status === "suspended"
                  ? "مش هتقدر تنشر رحلات طول ما حسابك موقوف، والتسجيل من جديد مش هيفك الإيقاف — لو شايف إن ده غلط، تواصل معانا من صفحة الأمان."
                  : profile.driver_status === "inactive"
                    ? "حسابك كسوّاق غير نشط حاليًا، فمش هتقدر تنشر رحلات. راجع بياناتك عشان تعرف الخطوة الجاية لتفعيله."
                    : "سجّل كسائق واعرض الكراسي الفاضية في مشاويرك بسعر كرسي تحدده ضمن حدود السعر المسموحة. بعد توثيق الطالب والسوّاق والعربية، الاشتراك ٢٠٠ جنيه للشهر الميلادي بس، والأجرة كلها ليك كاش من غير عمولة."}
            </p>
            <Link
              href={profile.driver_status === "suspended" ? "/safety" : "/driver/vehicles"}
              className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              {profile.driver_status === "suspended"
                ? "تواصل من صفحة الأمان"
                : profile.driver_status === "rejected" ||
                    profile.driver_status === "inactive"
                  ? "مراجعة بيانات السوّاق"
                  : "سجّل كسائق"}
            </Link>
          </section>
        )}

        {/* Grouped settings: edit / safety / delete / legal / logout */}
        <section className={cardCls} aria-label="إعدادات الحساب">
          <div className="divide-y divide-[var(--fs-border-subtle,var(--fs-border))]">
            <button
              type="button"
              onClick={() => (editing ? setEditing(false) : openEditor())}
              aria-expanded={editing}
              aria-controls={editing ? "profile-edit-form" : undefined}
              className={rowCls}
            >
              <span className={rowIconCls}>
                <Pencil className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className="flex-1">تعديل البيانات</span>
              <ChevronLeft
                className={`h-4 w-4 text-[var(--fs-text-subtle)] transition ${editing ? "-rotate-90" : ""}`}
                strokeWidth={2.4}
                aria-hidden="true"
              />
            </button>

            {editing ? (
              <form id="profile-edit-form" aria-label="تعديل البيانات" onSubmit={saveProfileEdits} className="space-y-3 py-4">
                {profileEmail ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-[var(--fs-border-subtle,var(--fs-border))] bg-[var(--fs-surface-2,var(--fs-surface-alt))] px-4 py-3 opacity-80">
                    <span className={rowIconCls}>
                      <Lock className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-medium text-[var(--fs-text-muted)]">
                        {profile.university_email ? "الإيميل الجامعي" : "الإيميل"} — مش بيتعدّل
                      </p>
                      <p dir="ltr" className="truncate text-right text-[14px] font-semibold leading-6 text-[var(--fs-text-muted)]">
                        {profileEmail}
                      </p>
                    </div>
                  </div>
                ) : null}
                <div>
                  <label htmlFor="edit-faculty" className="mb-1.5 block text-[13.5px] font-semibold">
                    الكلية
                  </label>
                  <select
                    id="edit-faculty"
                    disabled={savingEdit}
                    value={editFaculty}
                    onChange={(event) => setEditFaculty(event.target.value)}
                    className="fs-input"
                  >
                    <option value="" disabled>
                      اختار الكلية
                    </option>
                    {editFaculty &&
                    !["هندسة", "صيدلة", "علاج", "بزنس", "زراعة"].includes(editFaculty) ? (
                      <option value={editFaculty}>{editFaculty}</option>
                    ) : null}
                    {["هندسة", "صيدلة", "علاج", "بزنس", "زراعة"].map((faculty) => (
                      <option key={faculty} value={faculty}>
                        {faculty === "علاج" ? "علاج طبيعي" : faculty}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="rounded-[20px] border border-[var(--fs-border-subtle,var(--fs-border))] bg-[var(--fs-surface-2,var(--fs-surface-alt))] p-4">
                  <label htmlFor="edit-phone" className="mb-1.5 flex items-center gap-2 text-[13.5px] font-semibold">
                    <Phone className="h-[18px] w-[18px] text-[var(--fs-text-muted)]" strokeWidth={2.1} aria-hidden="true" />
                    رقم الموبايل (اختياري وخاص)
                  </label>
                  <input
                    id="edit-phone"
                    disabled={savingEdit}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    dir="ltr"
                    placeholder="01xxxxxxxxx"
                    value={editPhone}
                    aria-describedby="edit-phone-hint"
                    onChange={(event) => setEditPhone(event.target.value)}
                    className="fs-input text-right"
                  />
                  <p id="edit-phone-hint" className="mt-1.5 text-[12.5px] text-[var(--fs-text-muted)]">
                    رقمك مش بيظهر لباقي الطلبة، الإدارة بس. سيب الخانة فاضية واحفظ لو عايز تشيل الرقم من حسابك.
                  </p>
                </div>
                <p className="text-[12.5px] leading-[1.6] text-[var(--fs-text-muted)]">
                  الإيميل الجامعي والاسم مش بيتعدّلوا عشان التوثيق، وصورة
                  البروفايل بتتغيّر بالضغط عليها فوق (JPG أو PNG أو WebP،
                  ١٠ ميجا أو أقل).
                </p>
                {editError ? (
                  <p role="alert" className="text-sm font-medium text-[var(--fs-danger)]">
                    {editError}
                  </p>
                ) : null}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={anyBusy}
                    aria-busy={savingEdit || undefined}
                    className="tap flex h-[52px] flex-1 items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-60"
                  >
                    {savingEdit ? "بنحفظ..." : anyBusy ? "استنّى العملية الحالية تخلص" : "حفظ التعديلات"}
                  </button>
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => setEditing(false)}
                    className="tap flex h-[52px] items-center justify-center rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-2,var(--fs-surface-alt))] px-5 font-semibold text-[var(--fs-text)] transition active:scale-[0.985]"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            ) : null}

            {isAdmin ? (
              <Link href="/admin/verifications" className={rowCls}>
                <span className={rowIconCls}>
                  <BadgeCheck className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
                </span>
                <span className="flex-1">مراجعة التوثيقات (أدمن)</span>
                <ChevronLeft className="h-4 w-4 text-[var(--fs-text-subtle)]" strokeWidth={2.4} aria-hidden="true" />
              </Link>
            ) : null}
            <Link href="/safety" className={rowCls}>
              <span className={rowIconCls}>
                <ShieldAlert className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className="flex-1">الأمان والمساعدة</span>
              <ChevronLeft className="h-4 w-4 text-[var(--fs-text-subtle)]" strokeWidth={2.4} aria-hidden="true" />
            </Link>
            <Link href="/safety?type=data_request" className={rowCls}>
              <span className={rowIconCls}>
                <Lock className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className="flex-1">طلب حذف أو تصدير بياناتي</span>
              <ChevronLeft className="h-4 w-4 text-[var(--fs-text-subtle)]" strokeWidth={2.4} aria-hidden="true" />
            </Link>
            <Link href="/terms" className={rowCls}>
              <span className={rowIconCls}>
                <FileText className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className="flex-1">الشروط والأحكام</span>
              <ChevronLeft className="h-4 w-4 text-[var(--fs-text-subtle)]" strokeWidth={2.4} aria-hidden="true" />
            </Link>
            <Link href="/privacy" className={rowCls}>
              <span className={rowIconCls}>
                <ShieldCheck className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className="flex-1">سياسة الخصوصية</span>
              <ChevronLeft className="h-4 w-4 text-[var(--fs-text-subtle)]" strokeWidth={2.4} aria-hidden="true" />
            </Link>
            {/* Push + install lived in the old bottom-nav menu sheet;
                Gemini ruling 2026-12-20 (#1472): they move here, right
                before logout, so nothing is lost with the 3-tab bar. */}
            <PushMenuItem />
            <InstallMenuItem />
            <button
              type="button"
              onClick={logout}
              disabled={anyBusy}
              className={`${rowCls} text-[var(--fs-danger)]`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-danger-alert-bg-strong)] text-[var(--fs-danger)]">
                <LogOut className="h-5 w-5 -scale-x-100" strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className="flex-1">{loggingOut ? "بنخرجك…" : anyBusy ? "تسجيل الخروج (استنّى العملية الحالية تخلص)" : "تسجيل الخروج"}</span>
            </button>
          </div>
        </section>

        {/* Student verification */}
        <section id="student-verification" className={`${cardCls} scroll-mt-6`} aria-labelledby={verificationSectionTitleId}>
          <h2 id={verificationSectionTitleId} className="mb-3 text-[17px] font-bold">توثيق الطالب</h2>

          {profile.student_status === "suspended" ||
          profile.driver_status === "suspended" ? (
            <div className="rounded-2xl bg-[var(--fs-danger-alert-bg-strong)] p-4 text-[14px] font-medium text-[var(--fs-danger)]">
              {profile.student_status === "suspended"
                ? "حسابك موقوف حاليًا، فمش هتقدر تحجز أو تنشر رحلات. رفع الكارنيه تاني مش هيفك الإيقاف — لو شايف إن ده غلط، ابعتلنا من صفحة الأمان."
                : "حسابك كسوّاق موقوف حاليًا، فمش هتقدر تنشر رحلات كسوّاق (بس تقدر تشارك في رحلات تقسيم الطلبة عادي). رفع الكارنيه تاني مش هيفك إيقاف السوّاق — لو شايف إن ده غلط، ابعتلنا من صفحة الأمان."}
            </div>
          ) : profile.student_status === "verified" ? (
            <div className="rounded-2xl bg-[var(--fs-teal-soft)] p-4 text-[14px] font-medium text-[var(--fs-accent-text)]">
              توثيقك كطالب ساري حاليًا.
            </div>
          ) : profile.student_status === "pending_review" ||
            hasPendingSubmission ? (
            <div className="rounded-2xl bg-[var(--fs-orange-soft)] p-4 text-[14px] font-medium text-[var(--fs-brand-text)]">
              طلبك قيد المراجعة. حدّث الصفحة بعد المراجعة عشان تشوف النتيجة هنا —
              متبعتش طلب تاني لحد ما تظهر النتيجة.
            </div>
          ) : profile.student_status === "rejected" ? (
            <div className="rounded-2xl bg-[var(--fs-danger-alert-bg-strong)] p-4 text-[14px] font-medium text-[var(--fs-danger)]">
              طلب التوثيق اترفض. راجع سبب الرفض تحت، وارفع صورة أو ملف PDF جديد
              لبطاقة الجامعة حسب السبب عشان تبعت طلب جديد.
            </div>
          ) : profile.student_status === "expired" ? (
            <div className="rounded-2xl bg-[var(--fs-danger-alert-bg-strong)] p-4 text-[14px] font-medium text-[var(--fs-danger)]">
              توثيقك كطالب انتهى. ارفع صورة أو ملف PDF حديث لبطاقة الجامعة تحت، وبعد
              مراجعة الإدارة والموافقة هيتجدد التوثيق، ويرجع الحجز والمطابقة لو مفيش إيقاف أو تقييد تاني.
            </div>
          ) : (
            <p className="mb-4 text-[14px] leading-[1.65] text-[var(--fs-text-muted)]">
              صوّر بطاقة الجامعة بشكل واضح، وبحيث الاسم والصورة والبيانات يكونوا
              ظاهرين.
            </p>
          )}

          {profile.restricted_until &&
          new Date(profile.restricted_until).getTime() > Date.now() ? (
            <div className="mt-4 rounded-2xl bg-[var(--fs-orange-soft)] p-4 text-[14px] font-medium text-[var(--fs-brand-text)]">
              حسابك مقيّد مؤقتًا لحد{" "}
              <time dateTime={profile.restricted_until}>{new Date(profile.restricted_until).toLocaleString("ar-EG", {
                day: "numeric",
                month: "long",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZone: "Africa/Cairo",
              })}</time>
              .
            </div>
          ) : null}
          {latestSubmission && profile.student_status !== "verified" && (
            <div className="mt-4 rounded-2xl bg-[var(--fs-surface-2,var(--fs-surface-alt))] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">آخر طلب توثيق</span>
                <span
                  className={
                    submissionStatusMeta(latestSubmission.status).className
                  }
                >
                  {submissionStatusMeta(latestSubmission.status).label}
                </span>
              </div>
              {latestSubmission.status === "rejected" &&
                (latestSubmission.rejection_reason ? (
                  <p className="mt-2 text-sm text-[var(--fs-danger)]">
                    سبب الرفض: {latestSubmission.rejection_reason}
                  </p>
                ) : (
                  // Onboarding promises the reason is on the profile;
                  // legacy rejections may have none recorded.
                  <p className="mt-2 text-sm text-[var(--fs-danger)]">
                    الإدارة ما سجّلتش سبب محدد للرفض — ارفع صورة أو ملف PDF جديد لبطاقة
                    الجامعة، بحيث الاسم والصورة والبيانات يكونوا ظاهرين.
                  </p>
                ))}
            </div>
          )}

          {showStudentUpload && (
            <form onSubmit={handleStudentVerification} className="mt-4">
              <label
                htmlFor="student-id-photo"
                className="mb-2 block text-[13.5px] font-semibold"
              >
                صورة بطاقة الجامعة
              </label>
              {/* Round 13: the native file input renders its button in the
                  browser's UI language ("Choose file" / "No file chosen"
                  in English) even with lang="ar" on <html>. Hide it and
                  use an Arabic label button that shows the chosen file. */}
              <input
                ref={fileInputRef}
                id="student-id-photo"
                type="file"
                accept={DOCUMENT_ACCEPT}
                // No capture="environment": on phones it forces the live
                // camera and blocks the gallery/PDF choice the label
                // promises («اختار صورة الكارنيه أو ملف PDF»).
                onChange={handleFileChange}
                disabled={anyBusy}
                aria-describedby="student-id-photo-hint"
                className="peer sr-only"
              />
              <label
                htmlFor="student-id-photo"
                className={`tap flex min-h-[56px] w-full items-center justify-center rounded-2xl border-2 border-dashed border-[var(--fs-border-strong,var(--fs-border))] bg-[var(--fs-surface-2,var(--fs-surface-alt))] p-4 text-center text-sm font-bold text-[var(--fs-brand-text)] transition peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--fs-brand)] peer-focus-visible:ring-offset-2 ${anyBusy ? "pointer-events-none cursor-not-allowed opacity-60" : "cursor-pointer active:scale-[0.99]"}`}
              >
                <span className="break-all">
                  {selectedFile
                    ? `الملف المختار: ${selectedFile.name}`
                    : "اختار صورة الكارنيه أو ملف PDF"}
                </span>
              </label>

              <p id="student-id-photo-hint" className="mt-2.5 text-[13px] leading-[1.65] text-[var(--fs-text-muted)]">
                ارفع صورة واضحة لكارنيه جامعة هليوبوليس (JPG أو PNG أو WebP
                أو HEIC/HEIF، أو PDF — ١٠ ميجا أو أقل). الصورة بتترفع بشكل
                خاص ومش بتظهر لأي طالب تاني (الإدارة بتراجعها للتوثيق)، وبعد
                الموافقة هيتفعّل الحجز والمطابقة لو مفيش إيقاف أو تقييد تاني —
                والحالة هتظهر هنا لما تحدّث الصفحة.
              </p>

              {uploadError && (
                <p role="alert" className="mt-3 text-sm font-medium text-[var(--fs-danger)]">
                  {uploadError}
                </p>
              )}

              <button
                type="submit"
                disabled={anyBusy || !selectedFile}
                aria-busy={uploading}
                className="tap fs-c-btn-primary mt-4"
              >
                {uploading ? (uploadStage === "compressing" ? "بنضغط الصورة..." : uploadStage === "uploading" ? "بنرفع الصورة..." : "بنرفع الصورة وبنبعت الطلب...") : anyBusy && selectedFile ? "استنّى العملية الحالية تخلص" : "ابعت طلب التوثيق"}
              </button>
              {!selectedFile && !uploading && (
                <p className="mt-2 text-[13px] text-[var(--fs-text-muted)]">
                  اختار صورة الكارنيه الأول عشان يتفعّل زر الإرسال.
                </p>
              )}
            </form>
          )}

          {uploadSuccess && profile.student_status === "pending_review" && (
            <p
              aria-live="polite"
              className="mt-4 rounded-2xl bg-[var(--fs-teal-soft)] p-4 text-sm font-medium text-[var(--fs-accent-text)]"
            >
              {uploadSuccess}
            </p>
          )}

          {preview && generatedObjectKey && (
            <div className="mt-4 rounded-2xl bg-[var(--fs-surface-2,var(--fs-surface-alt))] p-4 text-xs text-[var(--fs-text-muted)]">
              <p className="mb-2 font-semibold">مفتاح الملف التجريبي:</p>
              <p dir="ltr" className="break-all text-left">
                {generatedObjectKey}
              </p>
            </div>
          )}
        </section>

        {/* Appearance */}
        <section className={cardCls} aria-labelledby={appearanceSectionTitleId}>
          <h2 id={appearanceSectionTitleId} className="mb-1 text-[17px] font-bold">المظهر</h2>
          <p className="mb-3.5 text-[13px] leading-[1.65] text-[var(--fs-text-muted)]">
            اختار ثيم التطبيق: نهاري أبيض أو ليلي غامق. لحد ما تختار،
            التطبيق بيتبع إعداد جهازك، واختيارك بيتحفظ في المتصفح ده بس —
            مش على حسابك، فممكن يختلف على جهاز تاني.
          </p>
          <ThemeSegmentedControl />
        </section>

        {/* Blocked users */}
        <section className={cardCls} aria-labelledby={blockedSectionTitleId}>
          <h2 id={blockedSectionTitleId} className="mb-1 flex items-center gap-2 text-[17px] font-bold">
            المستخدمون المحظورون
            <span className="fs-pill fs-pill-mute" aria-hidden="true">
              {blockListError && blockedUsers.length === 0 ? "؟" : blockedUsers.length.toLocaleString("ar-EG")}
            </span>
            <span className="sr-only">
              {blockListError && blockedUsers.length === 0 ? "عدد المحظورين غير معروف دلوقتي" : `عدد المحظورين ${blockedUsers.length.toLocaleString("ar-EG")}`}
            </span>
          </h2>
          <p className="mb-3.5 text-[13px] leading-[1.65] text-[var(--fs-text-muted)]">
            المحظور مش هيظهر لك في المطابقات الجاية، ومش هتقدروا تنضموا
            لرحلات بعض، ورسايله في شات الرحلة هتتخفي عنك إنت بس. تقدر
            تحظر حد من قائمة المشاركين في لوبي الرحلة، والحد الأقصى
            لقائمتك ٢٠٠ مستخدم.
          </p>
          {blockListError && (
            <p
              role="alert"
              className="mb-3 rounded-2xl border border-[var(--fs-danger)] bg-[var(--fs-surface-2,var(--fs-surface-alt))] px-4 py-3 text-sm font-semibold text-[var(--fs-danger)]"
            >
              {blockListError}
            </p>
          )}
          {blockedUsers.length === 0 ? (
            <p className="flex items-center gap-2.5 rounded-2xl bg-[var(--fs-surface-2,var(--fs-surface-alt))] px-4 py-3.5 text-[13.5px] font-medium text-[var(--fs-text-muted)]">
              <UserX className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden="true" />
              {blockListError
                ? "قائمة المحظورين مش ظاهرة دلوقتي — حدّث الصفحة عشان تشوفها."
                : "مفيش أي مستخدمين محظورين في قائمتك."}
            </p>
          ) : (
            <ul className="space-y-2">
              {blockedUsers.map((row) => (
                <li
                  key={row.blocked_id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--fs-surface-2,var(--fs-surface-alt))] px-4 py-3"
                >
                  <div className="min-w-0">
                    <p dir="auto" title={row.full_name ?? undefined} className="truncate font-semibold">
                      {row.full_name ?? "مستخدم محظور"}
                    </p>
                    {row.created_at && (
                      <p className="text-xs text-[var(--fs-text-muted)]">
                        اتحظر في{" "}
                        <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleDateString(
                          "ar-EG",
                          {
                            day: "numeric",
                            month: "long",
                            year: "numeric",
                            timeZone: "Africa/Cairo",
                          },
                        )}</time>
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={anyBusy}
                    aria-busy={unblockPendingId === row.blocked_id}
                    aria-label={
                      unblockPendingId === row.blocked_id
                        ? `بنلغي حظر ${row.full_name ?? "المستخدم المحظور"}`
                        : anyBusy
                          ? `إلغاء حظر ${row.full_name ?? "المستخدم المحظور"} (استنّى العملية الحالية تخلص)`
                          : `إلغاء حظر ${row.full_name ?? "المستخدم المحظور"}`
                    }
                    onClick={() => void handleUnblock(row.blocked_id)}
                    className="tap inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full border border-[var(--fs-danger)] px-3.5 py-1.5 text-xs font-bold text-[var(--fs-danger)] transition disabled:opacity-60"
                  >
                    {unblockPendingId === row.blocked_id
                      ? "لحظة…"
                      : "إلغاء الحظر"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

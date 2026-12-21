"use client";

// In-trip safety actions (issue #951): SOS + temporary trip-sharing
// link, reachable in one tap from the lobby and from the meetup/
// boarding screen during a live trip.
//
// SOS is two taps total (button -> confirm) so a pocket press cannot
// fire it, but there is no form and no friction in an emergency. It
// files a critical safety report with trip context + last known
// location through send_trip_sos and notifies the admins server-side;
// the copy never claims contact with emergency services — 122 stays
// one tap away next to it.
//
// Sharing creates a revocable, expiring link (create_trip_share_link);
// whoever opens it sees only status + driver first name/car + live
// location while the trip is live, and the link dies when the trip
// ends. Creating a new link revokes the previous one.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  PhoneCall,
  RefreshCw,
  Share2,
  Shield,
  ShieldCheck,
  Siren,
  Trash2,
} from "lucide-react";
import { getDb } from "@/lib/backend";
import { haptic } from "@/lib/haptics";
import {
  copyTextToClipboard,
  isShareAbortError,
  isShareInProgressError,
} from "@/lib/clipboard";

type Panel = "none" | "sos" | "share";
type SosState = "idle" | "sending" | "sent" | "error";
type ShareState = "idle" | "creating" | "ready" | "revoking" | "revoked" | "error";

const ACTIVE_STATUSES = ["matching", "locked", "boarding", "in_progress"];

function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    // Never let a slow GPS fix delay the SOS: 3s cap, then send
    // without it (the server falls back to the driver's live row).
    const timer = window.setTimeout(() => resolve(null), 3000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(timer);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        window.clearTimeout(timer);
        resolve(null);
      },
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 3000 },
    );
  });
}

export default function TripSafetyActions({
  tripId,
  status,
  isPreview,
  canShare,
  trigger = "floating",
  renderSos = true,
  renderShareCard = true,
}: {
  tripId: string;
  status: string;
  isPreview: boolean;
  // Family-share link is driver-carpool only (Taha 2026-12-20: student
  // ride-split groups are just students gathering — no tracking/share
  // clutter; SOS stays on every trip).
  canShare: boolean;
  // Lobby redesign (#1537, Taha-approved Gemini design): the lobby
  // header carries a shield trigger instead of the floating circle;
  // the meetup page keeps the quiet floating button (#1464). The
  // lobby renders two instances (header shield + driver share card
  // below) so each half can be placed independently.
  trigger?: "floating" | "header";
  renderSos?: boolean;
  renderShareCard?: boolean;
}) {
  const [panel, setPanel] = useState<Panel>("none");
  const [sosState, setSosState] = useState<SosState>("idle");
  const [shareState, setShareState] = useState<ShareState>("idle");
  const [shareUrl, setShareUrl] = useState("");
  const [shareExpiresAt, setShareExpiresAt] = useState("");
  const [copied, setCopied] = useState(false);
  // Busy lock is owned by a trip id, not a bare boolean: an action
  // still in flight for trip A must neither block trip B's actions
  // nor release B's lock when it finally settles.
  const busyRef = useRef<string | null>(null);
  // Separate re-entry guard for shareOrCopy, trip-keyed like
  // busyRef but independent of it: an open share sheet must not
  // block SOS/revoke, and a double-tap must not reject with
  // InvalidStateError and copy the live-tracking link behind the
  // still-open sheet.
  const sharingLinkRef = useRef<string | null>(null);
  // State is scoped to ONE trip: client-side navigation from trip A's
  // lobby/meetup to trip B's reuses this instance (same tree position,
  // trip prop flips without unmount), so A's open panel, SOS-sent
  // state and family share-token URL must never carry into B — the
  // revoke button in B would revoke B's link while showing A's URL.
  // Reset during render on trip change (React's adjust-state pattern);
  // call sites also key by tripId. tripIdRef lets an async handler
  // that started on A drop its result instead of painting it onto B.
  const tripIdRef = useRef(tripId);
  useEffect(() => {
    tripIdRef.current = tripId;
  }, [tripId]);
  const [stateTripId, setStateTripId] = useState(tripId);
  if (stateTripId !== tripId) {
    setStateTripId(tripId);
    setPanel("none");
    setSosState("idle");
    setShareState("idle");
    setShareUrl("");
    setShareExpiresAt("");
    setCopied(false);
  }

  const sendSos = useCallback(async () => {
    if (busyRef.current === tripId) return;
    busyRef.current = tripId;
    const forTripId = tripId;
    setSosState("sending");
    try {
      const db = getDb();
      if (isPreview || !db) {
        // Preview never files a real report; say so plainly.
        setSosState("error");
        return;
      }
      const fix = await currentPosition();
      // Trip changed mid-fix: the SOS was confirmed for the old trip,
      // so do not file it against (or paint its state onto) the new one.
      if (tripIdRef.current !== forTripId) return;
      const { error } = await db.rpc("send_trip_sos", {
        p_trip_id: tripId,
        p_lat: fix?.lat ?? null,
        p_lng: fix?.lng ?? null,
      });
      if (error) throw error;
      haptic("board");
      if (tripIdRef.current === forTripId) setSosState("sent");
    } catch {
      if (tripIdRef.current === forTripId) setSosState("error");
    } finally {
      if (busyRef.current === forTripId) busyRef.current = null;
    }
  }, [isPreview, tripId]);

  const createShareLink = useCallback(async () => {
    if (busyRef.current === tripId) return;
    busyRef.current = tripId;
    const forTripId = tripId;
    setShareState("creating");
    setCopied(false);
    try {
      const db = getDb();
      if (isPreview || !db) {
        setShareState("error");
        return;
      }
      const { data, error } = await db.rpc("create_trip_share_link", {
        p_trip_id: tripId,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      const token =
        row && typeof row === "object" && "token" in row
          ? String((row as { token: unknown }).token)
          : "";
      if (!token) throw new Error("missing-token");
      const expiresAt =
        row && typeof row === "object" && "expires_at" in row
          ? String((row as { expires_at: unknown }).expires_at ?? "")
          : "";
      // A token minted for the old trip must never render in the new
      // trip's panel (it stays live server-side until expiry/revoke
      // from its own trip, but is never shown against the wrong trip).
      if (tripIdRef.current !== forTripId) return;
      setShareUrl(`${window.location.origin}/trips/track/?t=${token}`);
      setShareExpiresAt(expiresAt);
      setShareState("ready");
    } catch {
      if (tripIdRef.current === forTripId) setShareState("error");
    } finally {
      if (busyRef.current === forTripId) busyRef.current = null;
    }
  }, [isPreview, tripId]);

  const revokeShareLink = useCallback(async () => {
    if (busyRef.current === tripId) return;
    busyRef.current = tripId;
    const forTripId = tripId;
    setShareState("revoking");
    try {
      const db = getDb();
      if (isPreview || !db) {
        setShareState("error");
        return;
      }
      const { error } = await db.rpc("revoke_trip_share_link", {
        p_trip_id: tripId,
      });
      if (error) throw error;
      if (tripIdRef.current !== forTripId) return;
      setShareUrl("");
      setShareExpiresAt("");
      setShareState("revoked");
    } catch {
      if (tripIdRef.current === forTripId) setShareState("error");
    } finally {
      if (busyRef.current === forTripId) busyRef.current = null;
    }
  }, [isPreview, tripId]);

  const shareOrCopy = useCallback(async () => {
    if (!shareUrl) return;
    if (sharingLinkRef.current === tripId) return;
    sharingLinkRef.current = tripId;
    const forTripId = tripId;
    const text = "تابع رحلتي على فير شير لحد ما أوصل بالسلامة:";
    try {
      try {
        if (navigator.share) {
          await navigator.share({ title: "فير شير", text, url: shareUrl });
          return;
        }
        throw new Error("no-share");
      } catch (err) {
        // Dismissed sheet (name-based, lib/clipboard — plain Error
        // objects from older webviews count too) or a sheet already
        // open elsewhere: silent. Copying instead would put the
        // live-tracking link on the clipboard of a user who chose
        // not to share it.
        if (isShareAbortError(err) || isShareInProgressError(err)) return;
        // Shared chain: bare clipboard.writeText silently did nothing
        // in in-app webviews without the Clipboard API. On total
        // failure the link stays visible below for manual copy.
        if (
          (await copyTextToClipboard(`${text} ${shareUrl}`)) &&
          tripIdRef.current === forTripId
        ) {
          setCopied(true);
        }
      }
    } finally {
      if (sharingLinkRef.current === forTripId) {
        sharingLinkRef.current = null;
      }
    }
  }, [shareUrl, tripId]);

  const shareExpiryLabel =
    shareExpiresAt && Number.isFinite(Date.parse(shareExpiresAt))
      ? new Intl.DateTimeFormat("ar-EG", {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
          timeZone: "Africa/Cairo",
        }).format(new Date(shareExpiresAt))
      : null;

  if (!ACTIVE_STATUSES.includes(status)) return null;

  // SOS trigger: quiet floating circle on the meetup page (Taha
  // 2026-12-20, Gemini spec #1464); shield in the lobby header per
  // the Taha-approved lobby redesign (#1537). Confirmation panel
  // unchanged either way — two taps total, 122 one tap away.
  return (
    <>
      {renderSos && (
        <button
          type="button"
          aria-label="طوارئ SOS"
          aria-expanded={panel === "sos"}
          onClick={() => {
            haptic("tap");
            setPanel(panel === "sos" ? "none" : "sos");
          }}
          className={
            trigger === "header"
              ? "tap flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[var(--fs-danger)] transition active:scale-[0.97]"
              : "tap fixed bottom-[calc(4rem+env(safe-area-inset-bottom)+0.75rem)] left-[max(1rem,calc(50%-215px+1rem))] z-40 flex h-12 w-12 flex-col items-center justify-center gap-0 rounded-full border border-[color-mix(in_srgb,var(--fs-danger)_40%,transparent)] bg-[var(--fs-surface)] text-[var(--fs-danger)] shadow-[var(--fs-shadow-elevated)] transition active:scale-[0.96] md:bottom-6"
          }
        >
          {trigger === "header" ? (
            <Shield className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <>
              <Siren className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              <span className="text-[8px] font-extrabold leading-none">SOS</span>
            </>
          )}
        </button>
      )}

      {renderSos && panel === "sos" && (
        <div
          className={`fixed inset-x-4 z-40 mx-auto max-w-[398px] rounded-2xl border border-[var(--fs-danger-border)] bg-[var(--fs-surface)] p-4 shadow-[var(--fs-shadow-elevated)] ${
            trigger === "header"
              ? "top-[calc(3.5rem+env(safe-area-inset-top)+4.25rem)]"
              : "bottom-[calc(4rem+env(safe-area-inset-bottom)+4.25rem)] md:bottom-20"
          }`}
        >
          {sosState === "sent" ? (
            <>
              <p role="status" className="flex items-start gap-2 text-[14px] font-bold leading-6 text-[var(--fs-text)]">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--fs-accent-text)]" strokeWidth={2.4} aria-hidden="true" />
                وصلنا بلاغك واتسجل عند الإدارة ببيانات الرحلة وموقعك. لو في
                خطر مباشر، كلم النجدة ١٢٢ دلوقتي.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <a
                  href="tel:122"
                  className="tap flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--fs-danger)_45%,transparent)] bg-[var(--fs-surface-1)] px-4 text-[15px] font-extrabold text-[var(--fs-danger)] transition active:scale-[0.98]"
                >
                  <PhoneCall className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
                  النجدة ١٢٢
                </a>
                <button
                  type="button"
                  onClick={() => setSosState("idle")}
                  className="tap flex min-h-[52px] items-center justify-center rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-1)] px-4 text-[15px] font-extrabold text-[var(--fs-text)] transition active:scale-[0.98]"
                >
                  ابعت بلاغ جديد
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-[14px] font-bold leading-6 text-[var(--fs-text)]">
                هتبعت بلاغ طوارئ للإدارة ببيانات الرحلة وآخر موقع معروف
                ليك، دلوقتي حالًا.
              </p>
              <p className="mt-1 text-[13px] leading-6 text-[var(--fs-text-muted)]">
                البلاغ بيتراجع من إدارة فير شير، ومش بيتصل بالطوارئ
                نيابة عنك. لو في خطر مباشر، اتصل بالنجدة الأول.
              </p>
              {sosState === "error" && (
                <p role="alert" className="mt-2 text-[13px] font-bold leading-6 text-[var(--fs-danger)]">
                  {isPreview
                    ? "وضع المعاينة: مفيش بلاغ حقيقي بيتبعت هنا."
                    : "مقدرناش نبعت البلاغ. جرّب تاني، ولو في خطر كلم ١٢٢ فورًا."}
                </p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={sosState === "sending"}
                  onClick={() => void sendSos()}
                  className="tap flex min-h-[52px] items-center justify-center rounded-2xl bg-[var(--fs-danger)] px-4 text-[15px] font-extrabold text-[var(--fs-on-danger)] transition active:scale-[0.98] disabled:opacity-60"
                >
                  {sosState === "sending" ? "بنبعت…" : "أيوه، ابعت SOS"}
                </button>
                <a
                  href="tel:122"
                  className="tap flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--fs-danger)_45%,transparent)] bg-[var(--fs-surface-1)] px-4 text-[15px] font-extrabold text-[var(--fs-danger)] transition active:scale-[0.98]"
                >
                  <PhoneCall className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
                  النجدة ١٢٢
                </a>
              </div>
            </>
          )}
        </div>
      )}

      {renderShareCard && canShare && (
        <section
          aria-label="مشاركة الرحلة"
          className="fs-card rounded-[20px] p-4"
        >
          <button
            type="button"
            aria-expanded={panel === "share"}
            onClick={() => {
              haptic("tap");
              setPanel(panel === "share" ? "none" : "share");
            }}
            className="tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-2)] px-4 text-[15px] font-extrabold text-[var(--fs-text)] transition active:scale-[0.98]"
          >
            <Share2 className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            شارك رحلتك
          </button>
          {panel === "share" && (
        <div className="mt-4 rounded-2xl bg-[var(--fs-surface-2)] p-4">
          <p className="text-[14px] font-bold leading-6 text-[var(--fs-text)]">
            ابعت لينك مؤقت لحد تثق فيه يتابع رحلتك لحد ما توصل.
          </p>
          <p className="mt-1 text-[13px] leading-6 text-[var(--fs-text-muted)]">
            اللي معاه اللينك هيشوف حالة الرحلة والموقع المباشر واسم
            السواق الأول وعربيته بس — من غير رقم موبايل ولا بيانات أي
            حد تاني. اللينك بيقفل لوحده لما الرحلة تخلص، وتقدر تلغيه
            في أي وقت.
          </p>
          {shareState === "ready" && shareUrl ? (
            <>
              <p
                dir="ltr"
                className="mt-3 break-all rounded-xl bg-[var(--fs-surface-1)] px-3 py-2 text-left text-[12px] font-semibold leading-5 text-[var(--fs-text-muted)]"
              >
                {shareUrl}
              </p>
              {shareExpiryLabel && (
                <p role="status" className="mt-2 text-[13px] font-bold leading-6 text-[var(--fs-text-muted)]">
                  اللينك شغال لحد {shareExpiryLabel}، وبيقفل قبلها لو
                  الرحلة خلصت.
                </p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void shareOrCopy()}
                  className="tap flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[14px] font-extrabold text-[var(--fs-on-brand)] transition active:scale-[0.98]"
                >
                  {copied ? (
                    <Check className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                  )}
                  {copied ? "اتنسخ" : "ابعت اللينك"}
                </button>
                <button
                  type="button"
                  onClick={() => void revokeShareLink()}
                  className="tap flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-1)] px-4 text-[14px] font-extrabold text-[var(--fs-danger)] transition active:scale-[0.98]"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                  إلغاء اللينك
                </button>
              </div>
              <button
                type="button"
                onClick={() => void createShareLink()}
                className="tap mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[13px] font-bold text-[var(--fs-text-muted)] transition active:scale-[0.98]"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                لينك جديد (اللينك الحالي هيتلغي)
              </button>
            </>
          ) : (
            <>
              {shareState === "revoked" && (
                <p role="status" className="mt-2 text-[13px] font-bold leading-6 text-[var(--fs-accent-text)]">
                  اللينك اتلغى، ومحدش يقدر يفتحه تاني.
                </p>
              )}
              {shareState === "error" && (
                <p role="alert" className="mt-2 text-[13px] font-bold leading-6 text-[var(--fs-danger)]">
                  {isPreview
                    ? "وضع المعاينة: مفيش لينك حقيقي بيتنشأ هنا."
                    : "مقدرناش نعمل اللينك. جرّب تاني كمان شوية."}
                </p>
              )}
              <button
                type="button"
                disabled={shareState === "creating" || shareState === "revoking"}
                onClick={() => void createShareLink()}
                className="tap mt-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-extrabold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.98] disabled:opacity-60"
              >
                <Share2 className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
                {shareState === "creating" ? "بنجهّز اللينك…" : "اعمل لينك مشاركة"}
              </button>
            </>
          )}
        </div>
          )}
        </section>
      )}
    </>
  );
}

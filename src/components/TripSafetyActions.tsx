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
import { useCallback, useRef, useState } from "react";
import {
  Check,
  Copy,
  PhoneCall,
  RefreshCw,
  Share2,
  ShieldCheck,
  Siren,
  Trash2,
} from "lucide-react";
import { getDb } from "@/lib/backend";
import { haptic } from "@/lib/haptics";
import { copyTextToClipboard } from "@/lib/clipboard";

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
}: {
  tripId: string;
  status: string;
  isPreview: boolean;
}) {
  const [panel, setPanel] = useState<Panel>("none");
  const [sosState, setSosState] = useState<SosState>("idle");
  const [shareState, setShareState] = useState<ShareState>("idle");
  const [shareUrl, setShareUrl] = useState("");
  const [shareExpiresAt, setShareExpiresAt] = useState("");
  const [copied, setCopied] = useState(false);
  const busyRef = useRef(false);

  const sendSos = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setSosState("sending");
    try {
      const db = getDb();
      if (isPreview || !db) {
        // Preview never files a real report; say so plainly.
        setSosState("error");
        return;
      }
      const fix = await currentPosition();
      const { error } = await db.rpc("send_trip_sos", {
        p_trip_id: tripId,
        p_lat: fix?.lat ?? null,
        p_lng: fix?.lng ?? null,
      });
      if (error) throw error;
      haptic("board");
      setSosState("sent");
    } catch {
      setSosState("error");
    } finally {
      busyRef.current = false;
    }
  }, [isPreview, tripId]);

  const createShareLink = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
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
      setShareUrl(`${window.location.origin}/trips/track/?t=${token}`);
      setShareExpiresAt(expiresAt);
      setShareState("ready");
    } catch {
      setShareState("error");
    } finally {
      busyRef.current = false;
    }
  }, [isPreview, tripId]);

  const revokeShareLink = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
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
      setShareUrl("");
      setShareExpiresAt("");
      setShareState("revoked");
    } catch {
      setShareState("error");
    } finally {
      busyRef.current = false;
    }
  }, [isPreview, tripId]);

  const shareOrCopy = useCallback(async () => {
    if (!shareUrl) return;
    const text = "تابع رحلتي على فير شير لحد ما أوصل بالسلامة:";
    try {
      if (navigator.share) {
        await navigator.share({ title: "فير شير", text, url: shareUrl });
        return;
      }
      throw new Error("no-share");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      // Shared chain: bare clipboard.writeText silently did nothing
      // in in-app webviews without the Clipboard API. On total
      // failure the link stays visible below for manual copy.
      if (await copyTextToClipboard(`${text} ${shareUrl}`)) {
        setCopied(true);
      }
    }
  }, [shareUrl]);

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

  return (
    <section
      aria-label="أدوات الأمان في الرحلة"
      className="fs-card rounded-[20px] p-4"
    >
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          aria-expanded={panel === "sos"}
          onClick={() => {
            haptic("tap");
            setPanel(panel === "sos" ? "none" : "sos");
          }}
          className="tap flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-[var(--fs-danger)] px-4 text-[15px] font-extrabold text-[var(--fs-on-danger)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.98]"
        >
          <Siren className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
          طوارئ SOS
        </button>
        <button
          type="button"
          aria-expanded={panel === "share"}
          onClick={() => {
            haptic("tap");
            setPanel(panel === "share" ? "none" : "share");
          }}
          className="tap flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-2)] px-4 text-[15px] font-extrabold text-[var(--fs-text)] transition active:scale-[0.98]"
        >
          <Share2 className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
          شارك رحلتك
        </button>
      </div>

      {panel === "sos" && (
        <div className="mt-4 rounded-2xl border border-[var(--fs-danger-border)] bg-[var(--fs-surface-2)] p-4">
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
  );
}

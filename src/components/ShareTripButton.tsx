"use client";

import { useRef, useState } from "react";
import { Check, Share2 } from "lucide-react";

import {
  buildTripSharePayload,
  isTripShareable,
  shareTripInvite,
  tripShareUnavailableReason,
  type TripShareInput,
  type TripShareOutcome,
} from "@/lib/trip-share";
import { copyTextToClipboard } from "@/lib/clipboard";

// Invite classmates to a joinable trip (issue #829): native share
// sheet where available, clipboard fallback with visible
// confirmation in in-app webviews / desktop browsers, and the raw
// link for manual copying when both fail. The payload carries only
// destination + departure window + canonical lobby link (see
// trip-share.ts) — no member names, phone numbers, coordinates or
// tracking. Rendered only while the trip can actually be joined
// (matching + seats + window open, mirroring reserve_trip_seat);
// with showUnavailable it stays visible but disabled with the
// honest reason, for surfaces like the lobby where the invite
// disappearing without a word would read as a bug.

type ShareTripButtonProps = TripShareInput & {
  showUnavailable?: boolean;
  className?: string;
  // Lobby redesign (#1537, Taha-approved Gemini design): compact
  // invite pill in the seats strip, icon-only share in the header,
  // and the orange empty-chat CTA — same share logic everywhere.
  variant?: "full" | "pill" | "icon" | "cta";
  label?: string;
};

const variantClassNames = {
  full: "tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 text-[15px] font-bold text-[var(--fs-brand-text)] transition active:scale-[0.985] disabled:opacity-60",
  pill: "tap inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-3 text-[12.5px] font-bold text-[var(--fs-brand-text)] transition active:scale-[0.97] disabled:opacity-60",
  icon: "tap flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[var(--fs-text-muted)] transition active:scale-[0.97] disabled:opacity-60",
  cta: "tap inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[image:var(--fs-brand-grad)] px-4 text-[13.5px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.97] disabled:opacity-60",
} as const;

export default function ShareTripButton({
  showUnavailable = false,
  className,
  variant = "full",
  label,
  ...input
}: ShareTripButtonProps) {
  const buttonClassName = variantClassNames[variant];
  // Outcome is keyed by trip id: a different trip in the same slot
  // (home sheet re-opened on another bubble) must not inherit the
  // previous trip's «اتنسخ» / failure state.
  const [outcomeState, setOutcomeState] = useState<{
    tripId: string;
    outcome: TripShareOutcome | "stale";
  } | null>(null);
  const outcome =
    outcomeState?.tripId === input.tripId ? outcomeState.outcome : null;
  const setOutcome = (next: TripShareOutcome | "stale") =>
    setOutcomeState({ tripId: input.tripId, outcome: next });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const shareable = isTripShareable(input);
  const payload = buildTripSharePayload(input);

  if (!shareable || !payload) {
    if (!showUnavailable) return null;
    const reason =
      tripShareUnavailableReason(input) ??
      "الدعوة مش متاحة للرحلة دي دلوقتي.";
    return (
      <div className={className}>
        <button
          type="button"
          disabled
          aria-describedby={`share-unavailable-${input.tripId}`}
          className={buttonClassName}
        >
          <Share2 className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
          {variant === "icon" ? (
            <span className="sr-only">{label ?? "ادعي زمايلك للرحلة"}</span>
          ) : (
            (label ?? "ادعي زمايلك للرحلة")
          )}
        </button>
        <p
          id={`share-unavailable-${input.tripId}`}
          className={
            variant === "full"
              ? "mt-1.5 text-center text-[12px] font-semibold text-[var(--fs-text-muted)]"
              : "sr-only"
          }
        >
          {reason}
        </p>
      </div>
    );
  }

  const handleShare = async () => {
    if (busyRef.current) return;
    // Re-check at tap time: a sheet/lobby left open past the window
    // end (or after the last seat filled) must not send an invite
    // to a trip nobody can join any more.
    if (!isTripShareable(input)) {
      setOutcome("stale");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await shareTripInvite(payload, {
        share:
          typeof navigator !== "undefined" && navigator.share
            ? (data) => navigator.share(data)
            : undefined,
        canShare:
          typeof navigator !== "undefined" && navigator.canShare
            ? (data) => navigator.canShare(data)
            : undefined,
        // Shared chain: Clipboard API + legacy textarea fallback
        // for in-app webviews / non-secure contexts. Throwing on
        // false keeps shareTripInvite's honest "failed" outcome.
        clipboardWrite: async (text) => {
          if (!(await copyTextToClipboard(text))) {
            throw new Error("copy-failed");
          }
        },
      });
      // Dismissing the share sheet is not an error and not a
      // success: leave the button exactly as it was.
      if (result !== "aborted") setOutcome(result);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => void handleShare()}
        disabled={busy}
        aria-busy={busy || undefined}
        aria-live="polite"
        className={buttonClassName}
      >
        {outcome === "copied" ? (
          <Check className="h-5 w-5" strokeWidth={2.6} aria-hidden="true" />
        ) : (
          <Share2 className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
        )}
        {variant === "icon" ? (
          <span className="sr-only">
            {busy
              ? "لحظة…"
              : outcome === "copied"
                ? "اتنسخ لينك الدعوة"
                : (label ?? "ادعي زمايلك للرحلة")}
          </span>
        ) : busy ? (
          "لحظة…"
        ) : outcome === "copied" ? (
          variant === "pill" ? "اتنسخ ✓" : "اتنسخ لينك الدعوة — ابعته لزمايلك"
        ) : outcome === "shared" ? (
          variant === "pill" ? "تمت ✓" : "تمت المشاركة — ادعي زمايلك تاني"
        ) : (
          (label ?? "ادعي زمايلك للرحلة")
        )}
      </button>
      {outcome === "stale" ? (
        <p
          role="alert"
          className="mt-2 text-center text-[12.5px] font-semibold leading-5 text-[var(--fs-danger)]"
        >
          {tripShareUnavailableReason(input) ??
            "الدعوة مش متاحة للرحلة دي دلوقتي."}
        </p>
      ) : outcome === "failed" ? (
        <div role="alert" className="mt-2 text-center">
          <p className="text-[12.5px] font-semibold leading-5 text-[var(--fs-danger)]">
            مقدرناش نشارك أو ننسخ اللينك. انسخه من هنا وابعته لزمايلك:
          </p>
          <p
            dir="ltr"
            className="mt-1 select-all break-all rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-3 py-2 text-[12px] font-semibold text-[var(--fs-text)]"
          >
            {payload.url}
          </p>
        </div>
      ) : null}
    </div>
  );
}

"use client";

// Unified empty state (#945): every core empty screen/list leads to a
// clear next step instead of a dead end. One component so My Trips,
// its filter-empty state, and the notifications panel share the same
// look in both themes. Rendered only after a genuinely successful
// fetch — loading skeletons and error/retry states stay separate in
// the callers and must never be replaced by this component.

import type { ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";

export type EmptyStateAction = {
  label: string;
  href?: string;
  onClick?: () => void;
};

type EmptyStateProps = {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  primaryAction: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  /** Compact density for panels (notifications) instead of a full card. */
  compact?: boolean;
  headingId?: string;
  /** Announce politely when the state appears from a filter change. */
  live?: boolean;
};

const primaryClass =
  "tap flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[color-mix(in_srgb,var(--fs-brand)_35%,transparent)]";
const secondaryClass =
  "tap flex min-h-[44px] w-full items-center justify-center rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 text-[14px] font-bold text-[var(--fs-text)] transition active:scale-[0.985] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[color-mix(in_srgb,var(--fs-brand)_35%,transparent)]";

function ActionButton({
  action,
  className,
}: {
  action: EmptyStateAction;
  className: string;
}) {
  if (action.href) {
    return (
      <Link href={action.href} onClick={action.onClick} className={className}>
        {action.label}
      </Link>
    );
  }
  return (
    <button type="button" onClick={action.onClick} className={className}>
      {action.label}
    </button>
  );
}

export default function EmptyState({
  icon: Icon,
  title,
  description,
  primaryAction,
  secondaryAction,
  compact = false,
  headingId,
  live = false,
}: EmptyStateProps) {
  const content = (
    <>
      <span
        aria-hidden="true"
        className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-[20px] bg-[var(--fs-surface-alt)] text-[var(--fs-brand-text)]"
      >
        <Icon className="h-8 w-8" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <h2 id={headingId} className="mb-2 text-[16px] font-bold text-[var(--fs-text)]">
        {title}
      </h2>
      <p className="mx-auto max-w-[320px] text-[14px] leading-6 text-[var(--fs-text-muted)]">
        {description}
      </p>
      <div className="mx-auto mt-5 flex w-full max-w-sm flex-col gap-2">
        <ActionButton action={primaryAction} className={primaryClass} />
        {secondaryAction ? (
          <ActionButton action={secondaryAction} className={secondaryClass} />
        ) : null}
      </div>
    </>
  );

  if (compact) {
    return (
      <div
        className="fs-pop-in flex flex-col items-center px-6 py-10 text-center"
        role={live ? "status" : undefined}
        aria-live={live ? "polite" : undefined}
      >
        {content}
      </div>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      role={live ? "status" : undefined}
      aria-live={live ? "polite" : undefined}
      className="fs-card fs-pop-in rounded-[20px] p-6 text-center"
    >
      {content}
    </section>
  );
}

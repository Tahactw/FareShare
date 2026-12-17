"use client";

/**
 * GROUP C polish primitives (2026-12-15, Gemini 3.1 Pro spec).
 * FsGuestGate kills the guest-state void: gate card + value/preview
 * card so a signed-out driver/student sees why signing in is worth it
 * instead of one card floating over an empty viewport.
 * FsLegalCrossNav ends the terms/privacy/safety dead-end footer.
 */
import { useId } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ChevronLeft } from "lucide-react";

export type FsGateRow = {
  icon: LucideIcon;
  title: string;
  sub: string;
};

export function FsGuestGate({
  icon: Icon,
  title,
  sub,
  ctaLabel,
  ctaHref,
  previewTitle,
  rows,
  secondary,
}: {
  icon: LucideIcon;
  title: string;
  sub: string;
  ctaLabel: string;
  ctaHref: string;
  previewTitle?: string;
  rows?: FsGateRow[];
  secondary?: { label: string; href: string };
}) {
  const gateTitleId = useId();
  const previewTitleId = useId();
  return (
    <div className="fs-c-gate-wrap">
      <section className="fs-c-card p-5" aria-labelledby={gateTitleId}>
        <span className="fs-c-gate-icon" aria-hidden="true">
          <Icon className="h-6 w-6" strokeWidth={2} />
        </span>
        <h2 id={gateTitleId} className="mt-3.5 text-[18px] font-bold leading-snug text-[var(--fs-text)]">
          {title}
        </h2>
        <p className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
          {sub}
        </p>
        <Link href={ctaHref} className="tap fs-c-btn-primary mt-4">
          {ctaLabel}
        </Link>
        {secondary ? (
          <Link
            href={secondary.href}
            className="tap fs-c-btn-outline mt-2 w-full"
          >
            {secondary.label}
          </Link>
        ) : null}
      </section>

      {rows && rows.length > 0 ? (
        <section
          className="fs-c-card p-5"
          aria-labelledby={previewTitle ? previewTitleId : undefined}
        >
          {previewTitle ? (
            <h3 id={previewTitleId} className="text-[13px] font-bold text-[var(--fs-text-muted)]">
              {previewTitle}
            </h3>
          ) : null}
          <ul className="mt-3.5 space-y-3.5">
            {rows.map((row) => (
              <li key={row.title} className="fs-c-value-row">
                <span className="fs-c-value-tile" aria-hidden="true">
                  <row.icon className="h-[18px] w-[18px]" strokeWidth={2} />
                </span>
                <span>
                  <span className="block text-sm font-bold leading-6 text-[var(--fs-text)]">
                    {row.title}
                  </span>
                  <span className="block text-[13px] leading-5 text-[var(--fs-text-muted)]">
                    {row.sub}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const LEGAL_LINKS = {
  terms: { href: "/terms/", label: "الشروط والأحكام" },
  privacy: { href: "/privacy/", label: "سياسة الخصوصية" },
  safety: { href: "/safety/", label: "الأمان والمساعدة" },
} as const;

export function FsLegalCrossNav({
  current,
}: {
  current: keyof typeof LEGAL_LINKS;
}) {
  const others = (
    Object.keys(LEGAL_LINKS) as Array<keyof typeof LEGAL_LINKS>
  ).filter((key) => key !== current);
  return (
    <nav className="fs-c-legal-nav" aria-label="صفحات تانية تهمك">
      {others.map((key) => (
        <Link key={key} href={LEGAL_LINKS[key].href} className="tap">
          <span>{LEGAL_LINKS[key].label}</span>
          <ChevronLeft
            className="h-4 w-4 shrink-0 text-[var(--fs-text-muted)]"
            strokeWidth={2.2}
            aria-hidden="true"
          />
        </Link>
      ))}
    </nav>
  );
}

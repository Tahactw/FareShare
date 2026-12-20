'use client';

// Premium driver card shown before joining (issue #952): photo,
// name, verification badges, real rating + completed trips, and the
// car — the two-second trust check, Uber/Careem style. A new driver
// shows «جديد على FareShare» instead of the fake default 5.0
// (normalizeDriverTrust enforces that). Never receives or renders
// phone, email, documents, or plate.

import { BadgeCheck, Car, Sparkles, Star } from 'lucide-react';
import {
  normalizeDriverTrust,
  type DriverTrustInput,
} from '@/lib/driver-trust';
import { nameInitial } from '@/lib/display-name';

const numberFormatter = new Intl.NumberFormat('ar-EG');
const ratingFormatter = new Intl.NumberFormat('ar-EG', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export type DriverTrustCardProps = DriverTrustInput & {
  name: string;
  faculty?: string | null;
  avatarUrl?: string | null;
  vehicleLabel?: string | null;
  /** e.g. plate shows after joining; omitted inside the lobby. */
  vehicleNote?: string | null;
};

function tripCountLabel(count: number): string {
  if (count === 1) return 'مشوار واحد مكتمل';
  if (count === 2) return 'مشوارين مكتملين';
  return `${numberFormatter.format(count)} مشوار مكتمل`;
}

function ratingCountLabel(count: number): string {
  if (count === 1) return 'تقييم واحد';
  if (count === 2) return 'تقييمين';
  return `${numberFormatter.format(count)} تقييم`;
}

export default function DriverTrustCard(props: DriverTrustCardProps) {
  const trust = normalizeDriverTrust(props);
  const badges = [
    trust.studentVerified ? 'طالب موثّق' : null,
    trust.driverVerified ? 'سائق موثّق' : null,
    trust.vehicleVerified ? 'العربية موثّقة' : null,
  ].filter((badge): badge is string => badge !== null);

  return (
    <div className="rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-4 py-3.5">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[var(--fs-brand)] bg-[var(--fs-orange-soft)] text-[20px] font-black text-[var(--fs-brand-text)]"
        >
          {props.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={props.avatarUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            nameInitial(props.name, '؟')
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-black leading-6 text-[var(--fs-text)]">
            {props.name}
            {props.faculty ? (
              <span className="text-[13px] font-bold text-[var(--fs-text-muted)]">
                {' • '}
                {props.faculty}
              </span>
            ) : null}
          </span>
          {trust.isRated && trust.ratingAvg !== null ? (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-bold text-[var(--fs-text)]">
              <span className="inline-flex items-center gap-1">
                <Star
                  className="h-4 w-4 fill-[var(--fs-brand)] text-[var(--fs-brand)]"
                  aria-hidden="true"
                />
                <span className="tabular-nums">
                  {ratingFormatter.format(trust.ratingAvg)}
                </span>
                <span className="font-semibold text-[var(--fs-text-muted)]">
                  ({ratingCountLabel(trust.ratingCount)})
                </span>
              </span>
              {trust.completedTrips > 0 ? (
                <span className="font-semibold text-[var(--fs-text-muted)]">
                  • {tripCountLabel(trust.completedTrips)}
                </span>
              ) : null}
            </span>
          ) : (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-bold text-[var(--fs-text-muted)]">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                جديد على FareShare — لسه مفيش تقييمات
              </span>
              {trust.completedTrips > 0 ? (
                <span>• {tripCountLabel(trust.completedTrips)}</span>
              ) : null}
            </span>
          )}
        </span>
      </div>

      {badges.length > 0 ? (
        <ul aria-label="حالة التوثيق" className="mt-3 flex flex-wrap gap-1.5">
          {badges.map((badge) => (
            <li
              key={badge}
              className="fs-trust-chip fs-trust-chip-verified !px-2.5 !py-1 !text-[12px] font-bold"
            >
              <BadgeCheck className="h-4 w-4" aria-hidden="true" />
              {badge}
            </li>
          ))}
        </ul>
      ) : null}

      {props.vehicleLabel || props.vehicleNote ? (
        <p className="mt-3 flex items-center gap-2 text-[13.5px] font-bold leading-6 text-[var(--fs-text)]">
          <Car
            className="h-5 w-5 shrink-0 text-[var(--fs-brand-text)]"
            aria-hidden="true"
          />
          <span>
            {props.vehicleLabel ?? props.vehicleNote}
            {props.vehicleLabel && props.vehicleNote ? (
              <span className="font-semibold text-[var(--fs-text-muted)]">
                {' — '}
                {props.vehicleNote}
              </span>
            ) : null}
          </span>
        </p>
      ) : null}
    </div>
  );
}

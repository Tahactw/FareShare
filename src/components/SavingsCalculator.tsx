"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  CalendarDays,
  Calculator,
  Fuel,
  PiggyBank,
  Route,
  Users,
} from "lucide-react";

const wholeNumberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

function formatWholeEgp(value: number) {
  return wholeNumberFormatter.format(Math.round(value));
}

type SliderFieldProps = {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  icon: ReactNode;
  onChange: (value: number) => void;
};

function SliderField({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  icon,
  onChange,
}: SliderFieldProps) {
  const [draft, setDraft] = useState(String(value));
  const displayValue = new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 1 }).format(value);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const normaliseValue = (nextValue: number) => {
    const clamped = Math.min(max, Math.max(min, nextValue));
    return Math.round(clamped / step) * step;
  };

  const commitDraft = () => {
    const parsedValue = Number(draft);

    if (!draft.trim() || !Number.isFinite(parsedValue)) {
      setDraft(String(value));
      return;
    }

    const nextValue = normaliseValue(parsedValue);
    onChange(nextValue);
    setDraft(String(nextValue));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label
          htmlFor={id}
          className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[#111827]"
        >
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EBF3FF] text-[#3B82F6]"
          >
            {icon}
          </span>
          <span>{label}</span>
        </label>

        <div className="flex shrink-0 items-center gap-2 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2">
          <input
            type="number"
            aria-label={`${label} بالأرقام`}
            dir="ltr"
            min={min}
            max={max}
            step={step}
            value={draft}
            onChange={(event) => {
              const rawValue = event.target.value;
              const parsedValue = event.target.valueAsNumber;

              setDraft(rawValue);

              if (
                Number.isFinite(parsedValue) &&
                parsedValue >= min &&
                parsedValue <= max
              ) {
                onChange(normaliseValue(parsedValue));
              }
            }}
            onBlur={commitDraft}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            className="w-16 bg-transparent text-center text-sm font-bold text-[#111827] outline-none"
          />
          <span className="whitespace-nowrap text-xs font-medium text-[#6B7280]">
            {unit}
          </span>
        </div>
      </div>

      <input
        id={id}
        type="range"
        dir="ltr"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${value} ${unit}`}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-2 w-full cursor-pointer accent-[#3B82F6] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#3B82F6]"
      />

      <div
        dir="ltr"
        aria-hidden="true"
        className="flex items-center justify-between text-xs font-medium text-[#6B7280]"
      >
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}

export default function SavingsCalculator() {
  const [km, setKm] = useState(12);
  const [price, setPrice] = useState(20);
  const [people, setPeople] = useState(4);
  const [daysPerWeek, setDaysPerWeek] = useState(4);

  const oneWayFuel = km * 8/100 * price;
  const roundTrip = oneWayFuel * 2;
  const soloPerDay = roundTrip;
  const sharePerDay = roundTrip / people;
  const savingPerDay = soloPerDay - sharePerDay;
  const savingPerMonth = savingPerDay * daysPerWeek * 4;

  return (
    <section
      dir="rtl"
      aria-labelledby="savings-calculator-title"
      className="w-full rounded-3xl border border-[#E9EDF2] bg-white p-5 shadow-[0_18px_50px_rgba(17,24,39,0.06)] sm:p-8"
    >
      <div className="mb-7 flex items-start gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EBF3FF] text-[#3B82F6]">
          <Calculator className="h-6 w-6" aria-hidden="true" />
        </div>
        <div>
          <p className="mb-1 text-sm font-semibold text-[#3B82F6]">
            حاسبة توفير شفافة للطلبة
          </p>
          <h2
            id="savings-calculator-title"
            className="text-2xl font-bold tracking-tight text-[#111827] sm:text-3xl"
          >
            احسب توفيرك في مشوار الجامعة
          </h2>
          <p className="mt-2 leading-7 text-[#6B7280]">
            ظبّط الأرقام على مشوارك وشوف هتوفر قد إيه لما تقسّموا تكلفة
            البنزين.
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6 rounded-2xl bg-[#F6F7F9] p-5 sm:p-6">
          <SliderField
            id="trip-distance"
            label="مسافة المشوار في اتجاه واحد"
            value={km}
            min={3}
            max={60}
            step={1}
            unit="كم"
            icon={<Route className="h-5 w-5" />}
            onChange={setKm}
          />

          <SliderField
            id="fuel-price"
            label="سعر لتر البنزين"
            value={price}
            min={10}
            max={30}
            step={0.5}
            unit="ج.م/لتر"
            icon={<Fuel className="h-5 w-5" />}
            onChange={setPrice}
          />

          <SliderField
            id="people-count"
            label="عدد المشاركين في التقسيم (شامل السائق)"
            value={people}
            min={2}
            max={5}
            step={1}
            unit="أفراد"
            icon={<Users className="h-5 w-5" />}
            onChange={setPeople}
          />

          <SliderField
            id="university-days"
            label="أيام الجامعة في الأسبوع"
            value={daysPerWeek}
            min={1}
            max={6}
            step={1}
            unit="أيام"
            icon={<CalendarDays className="h-5 w-5" />}
            onChange={setDaysPerWeek}
          />
        </div>

        <div
          aria-live="polite"
          className="flex flex-col gap-4 rounded-2xl border border-[#DBEAFE] bg-[#F8FBFF] p-5 sm:p-6"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
              <p className="text-sm font-medium text-[#6B7280]">
                تكلفة يومك لوحدك
              </p>
              <p className="mt-3 flex flex-wrap items-baseline gap-2 text-[#111827]">
                <span className="text-2xl font-bold">
                  {formatWholeEgp(soloPerDay)}
                </span>
                <span className="text-sm font-semibold text-[#6B7280]">
                  ج.م
                </span>
              </p>
            </div>

            <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
              <p className="text-sm font-medium text-[#6B7280]">
                نصيبك لما تقسّموا
              </p>
              <p className="mt-3 flex flex-wrap items-baseline gap-2 text-[#111827]">
                <span className="text-2xl font-bold">
                  {formatWholeEgp(sharePerDay)}
                </span>
                <span className="text-sm font-semibold text-[#6B7280]">
                  ج.م
                </span>
              </p>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-2xl bg-[#3B82F6] p-6 text-white shadow-[0_14px_30px_rgba(59,130,246,0.22)]">
            <div
              aria-hidden="true"
              className="absolute -left-8 -top-10 h-32 w-32 rounded-full bg-white/10"
            />
            <div className="relative flex items-center justify-between gap-4">
              <p className="text-base font-semibold text-blue-50">
                توفيرك في الشهر
              </p>
              <PiggyBank
                className="h-7 w-7 text-blue-100"
                aria-hidden="true"
              />
            </div>
            <p className="relative mt-3 flex flex-wrap items-baseline gap-3">
              <span className="text-4xl font-extrabold tracking-tight sm:text-5xl">
                {formatWholeEgp(savingPerMonth)}
              </span>
              <span className="text-lg font-bold text-blue-100">ج.م</span>
            </p>
            <p className="relative mt-3 text-sm leading-6 text-blue-50">
              توفيرك مقارنة بإنك تروح وترجع لوحدك.
            </p>
          </div>

          <p className="mt-auto text-xs leading-6 text-[#6B7280]">
            الاستهلاك ٨ لتر/١٠٠كم، المشوار رايح جاي، الشهر ٤ أسابيع
          </p>
        </div>
      </div>
    </section>
  );
}

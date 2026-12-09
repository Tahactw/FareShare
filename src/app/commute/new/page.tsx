'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { getDb } from '@/lib/backend';

type ModePreference = 'either' | 'driver_carpool' | 'rider_split';

type Corridor = {
  label: string;
  lat: number;
  lng: number;
};

const CORRIDORS: Corridor[] = [
  { label: 'مدينة نصر', lat: 30.0566, lng: 31.326 },
  { label: 'الكوربة ومصر الجديدة', lat: 30.0919, lng: 31.3256 },
  { label: 'التجمع الخامس', lat: 30.0074, lng: 31.4289 },
  { label: 'المعادي', lat: 29.9602, lng: 31.2769 },
  { label: 'الدقي والزمالك', lat: 30.0383, lng: 31.2119 },
  { label: 'الرحاب ومدينتي', lat: 30.0561, lng: 31.4873 },
];

const MODE_OPTIONS: Array<{ value: ModePreference; label: string }> = [
  { value: 'either', label: 'الاتنين ينفعوا' },
  { value: 'driver_carpool', label: 'عربية مع سوّاق' },
  { value: 'rider_split', label: 'تقسيم مشوار' },
];

const DEPARTURE_OPTIONS = [
  { minutes: 0, label: 'دلوقتي' },
  { minutes: 15, label: 'بعد ربع ساعة' },
  { minutes: 30, label: 'بعد نص ساعة' },
];

export default function NewCommutePage() {
  const router = useRouter();

  const [mode, setMode] = useState<ModePreference>('either');
  const [destination, setDestination] = useState('');
  const [destinationPoint, setDestinationPoint] = useState<string | null>(null);
  const [selectedCorridor, setSelectedCorridor] = useState<string | null>(null);
  const [departureAfterMinutes, setDepartureAfterMinutes] = useState(0);
  const [seatsNeeded, setSeatsNeeded] = useState(1);
  const [genderPolicy, setGenderPolicy] = useState('any');
  const [maxWaitMinutes, setMaxWaitMinutes] = useState(15);

  const [campusId, setCampusId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [storageChecked, setStorageChecked] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCampusId(window.localStorage.getItem('fareshare_campus_id'));
    setUserId(window.localStorage.getItem('fareshare_user_id'));
    setPreviewMode(getDb() === null);
    setStorageChecked(true);
  }, []);

  const missingOnboarding =
    storageChecked && (!campusId || !userId);

  function chooseCorridor(corridor: Corridor) {
    setDestination(corridor.label);
    setSelectedCorridor(corridor.label);

    // Amazon Location geocoding will replace these fixed approximate corridor points later.
    // PostgREST sends the PostGIS point as WKT: POINT(longitude latitude).
    setDestinationPoint(`POINT(${corridor.lng} ${corridor.lat})`);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const cleanDestination = destination.trim();
    if (!cleanDestination) {
      setError('اكتب أو اختار المكان اللي رايح له الأول.');
      return;
    }

    const db = getDb();

    if (db && (!campusId || !userId)) {
      setError('محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.');
      return;
    }

    setSubmitting(true);

    try {
      const start = new Date(
        Date.now() + departureAfterMinutes * 60 * 1000,
      );
      const end = new Date(start.getTime() + 30 * 60 * 1000);
      const expiresAt = new Date(end.getTime() + 2 * 60 * 60 * 1000);

      const payload = {
        campus_id: campusId ?? 'preview-campus',
        user_id: userId ?? 'preview-user',
        mode_preference: mode,
        destination_label: cleanDestination,
        destination_point: destinationPoint,
        departure_window_start: start.toISOString(),
        departure_window_end: end.toISOString(),
        seats_needed: seatsNeeded,
        gender_policy: genderPolicy,
        max_wait_minutes: maxWaitMinutes,
        status: 'searching',
        expires_at: expiresAt.toISOString(),
      };

      if (!db) {
        const previewIntentId = `preview-intent-${Date.now()}`;
        window.localStorage.setItem(
          'fareshare_preview_intent',
          JSON.stringify({ ...payload, id: previewIntentId }),
        );
        router.push(`/matches?intent=${encodeURIComponent(previewIntentId)}`);
        return;
      }

      const { data, error: insertError } = await db
        .from('commute_intents')
        .insert(payload)
        .select('id')
        .single();

      if (insertError) {
        throw insertError;
      }

      const inserted = data as { id: string } | null;
      if (!inserted?.id) {
        throw new Error('Missing commute intent id');
      }

      router.push(`/matches?intent=${encodeURIComponent(inserted.id)}`);
    } catch {
      setError('حصلت مشكلة وإحنا بنحفظ مشوارك. جرّب تاني كده.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900"
    >
      <div className="mx-auto max-w-2xl">
        <div className="mb-6">
          <p className="mb-1 text-sm font-semibold text-emerald-700">
            FareShare
          </p>
          <h1 className="text-3xl font-black">مشوار جديد</h1>
          <p className="mt-2 text-slate-600">
            قولنا رايح فين وإمتى، وإحنا ندوّر لك على ناس على خطك.
          </p>
        </div>

        {previewMode && (
          <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
            وضع المعاينة شغّال: مفيش اتصال بالسيرفر دلوقتي، فهنكمّل ببيانات
            تجريبية محفوظة على جهازك من غير ما أي حاجة تضيع أو تبوظ.
          </div>
        )}

        {missingOnboarding && (
          <div className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950">
            <p>
              لسه محتاجين نعرف جامعتك وحسابك قبل ما تبدأ مشوار حقيقي.
            </p>
            <Link
              href="/onboarding"
              className="mt-2 inline-block font-bold text-sky-700 underline underline-offset-4"
            >
              كمّل التعريف من هنا
            </Link>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"
        >
          <section>
            <label className="mb-3 block font-bold">نفسك في إيه؟</label>
            <div className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-100 p-1.5">
              {MODE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setMode(option.value)}
                  aria-pressed={mode === option.value}
                  className={`min-h-14 rounded-xl px-2 py-3 text-sm font-bold transition ${
                    mode === option.value
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </section>

          <section>
            <label htmlFor="destination" className="mb-2 block font-bold">
              إنت رايح فين؟
            </label>
            <input
              id="destination"
              type="text"
              value={destination}
              onChange={(event) => {
                setDestination(event.target.value);
                setDestinationPoint(null);
                setSelectedCorridor(null);
              }}
              placeholder="مثلاً: التجمع الخامس أو مدينة نصر"
              className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
            />

            <p className="mb-2 mt-4 text-sm font-semibold text-slate-600">
              أو اختار منطقة قريبة من وجهتك
            </p>
            <div className="flex flex-wrap gap-2">
              {CORRIDORS.map((corridor) => (
                <button
                  key={corridor.label}
                  type="button"
                  onClick={() => chooseCorridor(corridor)}
                  aria-pressed={selectedCorridor === corridor.label}
                  className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${
                    selectedCorridor === corridor.label
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300'
                  }`}
                >
                  {corridor.label}
                </button>
              ))}
            </div>
            {destinationPoint && (
              <p className="mt-3 text-xs leading-5 text-slate-500">
                سجلنا نقطة تقريبية للمنطقة. تحديد العنوان بدقة هيتضاف مع خدمة
                الخرائط بعدين.
              </p>
            )}
          </section>

          <section>
            <label className="mb-3 block font-bold">هتتحرك إمتى؟</label>
            <div className="grid grid-cols-3 gap-2">
              {DEPARTURE_OPTIONS.map((option) => (
                <button
                  key={option.minutes}
                  type="button"
                  onClick={() => setDepartureAfterMinutes(option.minutes)}
                  aria-pressed={departureAfterMinutes === option.minutes}
                  className={`rounded-2xl border px-3 py-3 text-sm font-bold transition ${
                    departureAfterMinutes === option.minutes
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              هندوّر في فترة نص ساعة من المعاد اللي اخترته.
            </p>
          </section>

          <section className="grid gap-5 sm:grid-cols-2">
            <div>
              <label className="mb-2 block font-bold">محتاج كام مكان؟</label>
              <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-2">
                <button
                  type="button"
                  onClick={() =>
                    setSeatsNeeded((current) => Math.max(1, current - 1))
                  }
                  disabled={seatsNeeded === 1}
                  aria-label="قلل عدد الأماكن"
                  className="h-11 w-11 rounded-xl bg-slate-100 text-2xl font-bold disabled:opacity-40"
                >
                  −
                </button>
                <span className="text-xl font-black">{seatsNeeded}</span>
                <button
                  type="button"
                  onClick={() =>
                    setSeatsNeeded((current) => Math.min(3, current + 1))
                  }
                  disabled={seatsNeeded === 3}
                  aria-label="زود عدد الأماكن"
                  className="h-11 w-11 rounded-xl bg-slate-100 text-2xl font-bold disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="gender-policy" className="mb-2 block font-bold">
                تفضيل الركاب
              </label>
              <select
                id="gender-policy"
                value={genderPolicy}
                onChange={(event) => setGenderPolicy(event.target.value)}
                className="min-h-[60px] w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-emerald-500"
              >
                <option value="any">مفيش تفضيل</option>
                <option value="female_only">ستات بس</option>
                <option value="male_only">رجالة بس</option>
              </select>
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between gap-3">
              <label htmlFor="max-wait" className="font-bold">
                تستنى قد إيه؟
              </label>
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">
                {maxWaitMinutes} دقيقة
              </span>
            </div>
            <input
              id="max-wait"
              type="range"
              min={5}
              max={30}
              step={5}
              value={maxWaitMinutes}
              onChange={(event) =>
                setMaxWaitMinutes(Number(event.target.value))
              }
              className="w-full accent-emerald-600"
            />
            <div className="mt-1 flex justify-between text-xs text-slate-500">
              <span>٥ دقايق</span>
              <span>٣٠ دقيقة</span>
            </div>
          </section>

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold leading-6 text-red-800"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-2xl bg-emerald-600 px-5 py-4 text-lg font-black text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60"
          >
            {submitting ? 'ثواني ونحفظ مشوارك…' : 'يلا دوّر على مشوار'}
          </button>
        </form>
      </div>
    </main>
  );
}

"use client";

import { Link2 } from "lucide-react";


import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { getDb } from "@/lib/backend";

type MeetupReference = {
  name?: string | null;
};

type TrackTripRow = {
  id?: string;
  destination_label?: string | null;
  origin_label?: string | null;
  status?: string | null;
  departure_window_start?: string | null;
  departure_window_end?: string | null;
  meetup_point_id?: string | null;
  meetup_point_name?: string | null;
  meetup_points?: MeetupReference | MeetupReference[] | null;
};

type StatusMeta = {
  label: string;
  className: string;
};

const chipBase =
  "inline-flex items-center rounded-full px-3 py-1 text-xs font-bold";

const timelineSteps = [
  {
    title: "الرحلة اتفتحت",
    description: "المشاركين بيجهّزوا وبيأكدوا أماكنهم.",
  },
  {
    title: "المجموعة اتأكدت",
    description: "الرحلة اتقفلت والتفاصيل الأساسية بقت جاهزة.",
  },
  {
    title: "الرحلة بدأت",
    description: "العربية اتحركت والرحلة جارية دلوقتي.",
  },
  {
    title: "الرحلة خلصت",
    description: "الرحلة اتقفلت. نتمنى تكونوا وصلتم بالسلامة.",
  },
];

function tripStatusMeta(status?: string | null): StatusMeta {
  switch (status) {
    case "open":
      return {
        label: "مفتوحة للمشاركين",
        className: `${chipBase} bg-blue-50 text-[#FFB03A]`,
      };
    // Round 16: "matching" (the default) and "boarding" are real CHECK
    // values; both fell through to the generic "قيد التجهيز" label.
    case "matching":
      return {
        label: "مفتوحة للمشاركين",
        className: `${chipBase} bg-blue-50 text-[#FFB03A]`,
      };
    case "boarding":
      return {
        label: "التجمع بدأ",
        className: `${chipBase} bg-blue-50 text-[#FFB03A]`,
      };
    case "locked":
    case "confirmed":
      return {
        label: "اتأكدت",
        className: `${chipBase} bg-violet-50 text-[#8B5CF6]`,
      };
    case "in_progress":
    case "started":
      return {
        label: "جارية دلوقتي",
        className: `${chipBase} bg-blue-50 text-[#FFB03A]`,
      };
    case "completed":
    case "settled":
      return {
        label: "خلصت",
        className: `${chipBase} bg-green-50 text-[#16A34A]`,
      };
    case "cancelled":
      return {
        label: "اتلغت",
        className: `${chipBase} bg-red-50 text-[#F87171]`,
      };
    default:
      return {
        label: "قيد التجهيز",
        className: `${chipBase} bg-amber-50 text-[#D97706]`,
      };
  }
}

function activeTimelineIndex(status?: string | null) {
  switch (status) {
    case "locked":
    case "confirmed":
      return 1;
    // Round 16: boarding comes after locked — the group is confirmed and
    // gathering at the meetup point.
    case "boarding":
      return 1;
    case "in_progress":
    case "started":
      return 2;
    case "completed":
    case "settled":
      return 3;
    default:
      return 0;
  }
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat("ar-EG", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat("ar-EG", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function departureWindow(trip: TrackTripRow) {
  const start = trip.departure_window_start;
  const end = trip.departure_window_end;

  if (!start) return "ميعاد التحرك لسه متحددش";

  const dateLabel = formatDate(start);
  const startTime = formatTime(start);
  const endTime = end ? formatTime(end) : null;

  if (!dateLabel || !startTime) return "ميعاد التحرك لسه متحددش";

  return endTime
    ? `${dateLabel}، من ${startTime} لحد ${endTime}`
    : `${dateLabel}، الساعة ${startTime}`;
}

function getMeetupPointName(trip: TrackTripRow) {
  if (trip.meetup_point_name) return trip.meetup_point_name;

  const embedded = trip.meetup_points;
  if (Array.isArray(embedded)) {
    return embedded[0]?.name ?? null;
  }

  return embedded?.name ?? null;
}

function createPreviewTrip(): TrackTripRow {
  const now = Date.now();

  return {
    id: "preview-trip",
    origin_label: "مدينة نصر",
    destination_label: "الجامعة - البوابة الرئيسية",
    status: "in_progress",
    departure_window_start: new Date(now - 15 * 60 * 1000).toISOString(),
    departure_window_end: new Date(now + 15 * 60 * 1000).toISOString(),
    meetup_point_name: "محطة المترو - المخرج الرئيسي",
  };
}

export default function PublicTripTrackingPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";

  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [trip, setTrip] = useState<TrackTripRow | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadTrip() {
      setLoading(true);
      setLoadError(null);
      setNotFound(false);
      setTrip(null);

      if (!token) {
        if (active) {
          setNotFound(true);
          setLoading(false);
        }
        return;
      }

      const db = getDb();

      if (!db) {
        if (!active) return;
        setPreview(true);
        setTrip(createPreviewTrip());
        setLoading(false);
        return;
      }

      setPreview(false);

      try {
        // Round 19: the track link is public — an anonymous visitor must be
        // able to read the trip in ANY status (locked / boarding /
        // in_progress / completed), not only while it is 'matching'. The
        // anon trips SELECT policy only allows status='matching', so a
        // direct select returned 0 rows once the trip started. The
        // SECURITY DEFINER get_trip_by_share_token() returns exactly one
        // trip for its exact 128-bit token, and only the columns this page
        // displays.
        const { data, error } = await db.rpc("get_trip_by_share_token", {
          p_token: token,
        });

        if (error) throw error;
        if (!active) return;

        const row = Array.isArray(data) ? data[0] : null;
        if (!row) {
          setNotFound(true);
          return;
        }

        let loadedTrip = row as unknown as TrackTripRow;

        if (
          loadedTrip.meetup_point_id &&
          !getMeetupPointName(loadedTrip)
        ) {
          const meetupResponse = await db
            .from("campus_meetup_points")
            .select("name")
            .eq("id", loadedTrip.meetup_point_id)
            .maybeSingle();

          if (!active) return;

          if (!meetupResponse.error && meetupResponse.data) {
            const meetup = meetupResponse.data as unknown as MeetupReference;
            loadedTrip = {
              ...loadedTrip,
              meetup_point_name: meetup.name ?? null,
            };
          }
        }

        if (active) setTrip(loadedTrip);
      } catch {
        if (active) {
          setLoadError("حصلت مشكلة وإحنا بنحمّل حالة الرحلة. جرّب تاني.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadTrip();

    return () => {
      active = false;
    };
  }, [token, reloadKey]);

  const status = tripStatusMeta(trip?.status);
  const cancelled = trip?.status === "cancelled";
  const activeIndex = activeTimelineIndex(trip?.status);

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#12181A] text-[15px] leading-relaxed text-[#F2F6F7]"
    >
      <div className="mx-auto max-w-[430px] px-4 py-6">
        <header className="mb-4 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-[#FFB03A]">FareShare</p>
            <h1 className="text-2xl font-extrabold">متابعة الرحلة</h1>
          </div>
          <span className={`${chipBase} bg-gray-100 text-[#9BAEB3]`}>
            قراءة فقط
          </span>
        </header>

        {preview && (
          <div className="mb-4 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-[#FFB03A]">
            <strong>وضع المعاينة:</strong> دي رحلة تجريبية لتوضيح شكل المتابعة،
            ومش بيانات مباشرة لرحلة حقيقية.
          </div>
        )}

        {loading ? (
          <div className="animate-pulse space-y-4" aria-label="جاري تحميل الرحلة">
            <div className="h-56 rounded-2xl bg-white" />
            <div className="h-72 rounded-2xl bg-white" />
          </div>
        ) : notFound ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <Link2 className="mx-auto mb-4 h-12 w-12 text-slate-300" strokeWidth={1.5} />
            <h2 className="mb-2 text-xl font-extrabold">
              اللينك مش صالح أو الرحلة خلصت
            </h2>
            <p className="mb-4 text-[#9BAEB3]">
              ممكن تطلب لينك متابعة جديد من الشخص اللي عامل الرحلة.
            </p>
            <Link
              href="/"
              className="block min-h-[48px] rounded-xl border border-[#3B82F6] px-4 py-3 font-bold text-[#FFB03A] transition active:scale-[0.98]"
            >
              ارجع لـ FareShare
            </Link>
          </section>
        ) : loadError ? (
          <section className="rounded-2xl border border-red-100 bg-white p-4 text-center shadow-sm">
            <p className="mb-4 text-[#F87171]">{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadKey((current) => current + 1)}
              className="min-h-[48px] w-full rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
            >
              جرّب تاني
            </button>
          </section>
        ) : trip ? (
          <>
            <section className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
              <div className="mb-4">
                <span className={status.className}>{status.label}</span>
              </div>

              <h2 className="mb-4 text-xl font-extrabold">
                {trip.destination_label ?? "وجهة الرحلة"}
              </h2>

              <dl className="space-y-4">
                <div>
                  <dt className="text-sm text-[#9BAEB3]">الرحلة من</dt>
                  <dd className="font-bold">
                    {/* Round 16: trips has no origin_label column, so this
                        row never rendered for real trips. The meetup point
                        name (already loaded) is the real origin; every trip
                        starts at the university. */}
                    {trip.origin_label ??
                      getMeetupPointName(trip) ??
                      "جامعة هليوبوليس"}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-[#9BAEB3]">ميعاد التحرك</dt>
                  <dd className="font-bold">{departureWindow(trip)}</dd>
                </div>
                <div>
                  <dt className="text-sm text-[#9BAEB3]">مكان التجمّع</dt>
                  <dd className="font-bold">
                    {getMeetupPointName(trip) ??
                      "مكان التجمّع لسه مش ظاهر على اللينك"}
                  </dd>
                </div>
              </dl>
            </section>

            {cancelled && (
              <div className="mb-4 rounded-2xl border border-red-100 bg-red-50 p-4 text-[#F87171]">
                <strong>الرحلة اتلغت.</strong> لو التغيير ده مفاجئ، كلم منشئ
                الرحلة قبل ما تتحرك من مكانك.
              </div>
            )}

            {/* No timeline for a cancelled trip: marking step 1 complete
                while the trip is cancelled contradicts the red notice above. */}
            {!cancelled && (
              <section className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                <h2 className="mb-4 text-lg font-extrabold">الرحلة وصلت لفين؟</h2>

                <div>
                  {timelineSteps.map((step, index) => {
                    const completed = index <= activeIndex;
                    const current = index === activeIndex;

                    return (
                    <div key={step.title} className="flex gap-4">
                      <div className="flex w-8 shrink-0 flex-col items-center">
                        <span
                          className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-sm font-extrabold ${
                            completed
                              ? "border-[#3B82F6] bg-[#FF9605] text-[#171717]"
                              : "border-gray-200 bg-white text-gray-400"
                          } ${current ? "ring-4 ring-blue-100" : ""}`}
                        >
                          {completed ? "✓" : index + 1}
                        </span>
                        {index < timelineSteps.length - 1 && (
                          <span
                            className={`w-0.5 flex-1 ${
                              index < activeIndex
                                ? "bg-[#FF9605]"
                                : "bg-gray-200"
                            }`}
                          />
                        )}
                      </div>

                      <div className="flex-1 pb-4">
                        <h3
                          className={`font-extrabold ${
                            completed ? "text-[#F2F6F7]" : "text-gray-400"
                          }`}
                        >
                          {step.title}
                        </h3>
                        <p
                          className={`text-sm ${
                            completed ? "text-[#9BAEB3]" : "text-gray-400"
                          }`}
                        >
                          {step.description}
                        </p>
                      </div>
                    </div>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="rounded-2xl border border-gray-100 bg-white p-4 text-center text-[#9BAEB3] shadow-sm">
              الصفحة دي للمتابعة بس، ومش بتعرض موقع مباشر للعربية أو بيانات
              شخصية للمشاركين.
            </div>
          </>
        ) : null}
      </div>
    </main>
  );
}

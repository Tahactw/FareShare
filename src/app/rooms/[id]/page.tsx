"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getDb,
  resolveSignedInUserId,
  type CampusMeetupPoint,
} from "@/lib/backend";
import { useUserRole } from "@/lib/useUserRole";
import {
  convertRoomToTrip,
  embeddedProfile,
  firstName,
  formatCountdown,
  joinOrCreateRoom,
  kickMember,
  leaveRoom,
  normalizeRoomMessage,
  postDriverOffer,
  roomsErrorMessage,
  setRoomMeetup,
  type DepartureRoom,
  type DepartureRoomMember,
  type DepartureRoomMessage,
} from "@/lib/rooms";
import {
  Car,
  Check,
  Clock,
  Crown,
  LogOut,
  MapPin,
  MessageCircle,
  Send,
  ShieldCheck,
  Users,
  UserX,
} from "lucide-react";

const arabicNumber = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

const arabicTime = new Intl.DateTimeFormat("ar-EG", {
  hour: "numeric",
  minute: "2-digit",
});

function formatMessageTime(value: string): string {
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return arabicTime.format(date);
  } catch {
    return "";
  }
}

function formatNullableNumber(value: number | null): string {
  return value !== null && Number.isFinite(value)
    ? arabicNumber.format(value)
    : "—";
}

export default function RoomPage() {
  const params = useParams();
  const router = useRouter();
  const { role } = useUserRole();

  const rawRoomId = params?.id;
  const roomId = typeof rawRoomId === "string" ? rawRoomId.trim() : "";

  const [room, setRoom] = useState<DepartureRoom | null>(null);
  const [members, setMembers] = useState<DepartureRoomMember[]>([]);
  const [messages, setMessages] = useState<DepartureRoomMessage[]>([]);
  const [meetupPoints, setMeetupPoints] = useState<CampusMeetupPoint[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [offerSeats, setOfferSeats] = useState(3);
  const [offerPrice, setOfferPrice] = useState("");
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const chatRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadRoom = useCallback(
    async (showLoading: boolean) => {
      if (!mountedRef.current) return;

      if (!roomId) {
        setLoading(false);
        return;
      }

      if (showLoading) {
        setLoading(true);
        setError(null);
      }

      try {
        const userId = await resolveSignedInUserId();
        if (!mountedRef.current) return;
        setMyId(userId);

        const db = getDb();
        if (!db) {
          setError("الباك إند مش متاح دلوقتي.");
          return;
        }

        const {
          data: roomData,
          error: roomError,
        } = await db
          .from("departure_rooms")
          .select("*")
          .eq("id", roomId)
          .maybeSingle();

        if (!mountedRef.current) return;

        if (roomError) {
          setError(roomsErrorMessage(roomError));
          return;
        }

        if (!roomData) {
          setRoom(null);
          setMembers([]);
          setMessages([]);
          setMeetupPoints([]);
          setError("الغرفة مش موجودة أو اتقفلت.");
          return;
        }

        const nextRoom = roomData as DepartureRoom;
        setRoom(nextRoom);
        setError(null);

        const [nextMembers, nextMessages, nextMeetupPoints] = await Promise.all([
          (async (): Promise<DepartureRoomMember[] | null> => {
            try {
              const result = await db
                .from("departure_room_members")
                .select(
                  "room_id, user_id, role, joined_at, user_profiles(full_name, faculty, driver_status)",
                )
                .eq("room_id", roomId)
                .order("joined_at", { ascending: true });

              if (result.error) throw result.error;
              return (result.data ?? []) as unknown as DepartureRoomMember[];
            } catch {
              return null;
            }
          })(),
          (async (): Promise<DepartureRoomMessage[] | null> => {
            try {
              const result = await db
                .from("departure_room_messages")
                .select(
                  "id, room_id, sender_id, kind, body, offer_seats, offer_price_egp, created_at, user_profiles(full_name, faculty, driver_status)",
                )
                .eq("room_id", roomId)
                .order("created_at", { ascending: true })
                .limit(200);

              if (result.error) throw result.error;
              const raw =
                (result.data ?? []) as unknown as DepartureRoomMessage[];
              return raw.map((message) => normalizeRoomMessage(message));
            } catch {
              return null;
            }
          })(),
          (async (): Promise<CampusMeetupPoint[] | null> => {
            try {
              if (!nextRoom.campus_id) return [];

              const result = await db
                .from("campus_meetup_points")
                .select("id,campus_id,name,landmark_hint")
                .eq("campus_id", nextRoom.campus_id)
                .eq("is_active", true)
                .order("name", { ascending: true });

              if (result.error) throw result.error;
              return (result.data ?? []) as CampusMeetupPoint[];
            } catch {
              return null;
            }
          })(),
        ]);

        if (!mountedRef.current) return;
        if (nextMembers !== null) setMembers(nextMembers);
        if (nextMessages !== null) setMessages(nextMessages);
        if (nextMeetupPoints !== null) setMeetupPoints(nextMeetupPoints);
      } catch (caught) {
        if (mountedRef.current) {
          setError(roomsErrorMessage(caught));
        }
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    [roomId],
  );

  useEffect(() => {
    if (!roomId) {
      setLoading(false);
      return;
    }

    void loadRoom(true);

    const pollId = window.setInterval(() => {
      void loadRoom(false);
    }, 3000);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void loadRoom(false);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(pollId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [loadRoom, roomId]);

  useEffect(() => {
    const tickId = window.setInterval(() => {
      if (mountedRef.current) setNow(Date.now());
    }, 1000);

    return () => window.clearInterval(tickId);
  }, []);

  useEffect(() => {
    const container = chatRef.current;
    if (!container) return;

    if (typeof container.scrollTo === "function") {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: "smooth",
      });
    } else {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages.length]);

  const myRole = myId
    ? members.find((member) => member.user_id === myId)?.role ?? null
    : null;
  const isAdmin = myRole === "admin";
  const isMember = myRole !== null;

  async function performAction(work: () => Promise<void>) {
    if (actionPending) return;

    setActionPending(true);
    setActionError(null);

    try {
      await work();
    } catch (caught) {
      if (mountedRef.current) {
        setActionError(roomsErrorMessage(caught));
      }
    } finally {
      if (mountedRef.current) {
        setActionPending(false);
        setConfirming(null);
      }
    }
  }

  function confirmAction(key: string, work: () => Promise<void>) {
    if (actionPending) return;

    if (confirming !== key) {
      setConfirming(key);
      setActionError(null);
      return;
    }

    void performAction(work);
  }

  async function sendChat() {
    if (
      sending ||
      actionPending ||
      !myId ||
      !myRole ||
      room?.status !== "open"
    ) {
      return;
    }

    const cleanBody = chatDraft.trim();
    if (!cleanBody) return;

    const db = getDb();
    if (!db) {
      setChatError("الرسالة ماتبعتتش. اتأكد من النت وجرب تاني.");
      return;
    }

    setSending(true);
    setChatError(null);

    try {
      const result = await db.from("departure_room_messages").insert({
        room_id: roomId,
        sender_id: myId,
        kind: "user",
        body: cleanBody,
      });

      if (result.error) throw result.error;
      if (!mountedRef.current) return;

      setChatDraft("");
      await loadRoom(false);
    } catch {
      if (mountedRef.current) {
        setChatError("الرسالة ماتبعتتش. اتأكد من النت وجرب تاني.");
      }
    } finally {
      if (mountedRef.current) setSending(false);
    }
  }

  if (!roomId) {
    return (
      <main dir="rtl" className="min-h-screen bg-slate-50 text-slate-900">
        <div className="flex min-h-[70vh] items-center justify-center px-5 pb-8 pt-6">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <p className="text-lg font-bold">لينك الغرفة مش واضح.</p>
            <Link
              href="/home"
              className="tap mt-5 inline-block rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white"
            >
              رجوع للرئيسية
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (loading && !room) {
    return (
      <main dir="rtl" className="min-h-screen bg-slate-50">
        <div className="mx-auto max-w-2xl px-5 pb-8 pt-6">
          <div className="animate-pulse space-y-4" aria-label="جاري تحميل الغرفة">
            <div className="h-36 rounded-3xl bg-slate-200" />
            <div className="h-44 rounded-3xl bg-slate-200" />
            <div className="h-80 rounded-3xl bg-slate-200" />
          </div>
        </div>
      </main>
    );
  }

  if (!room) {
    return (
      <main dir="rtl" className="min-h-screen bg-slate-50 text-slate-900">
        <div className="flex min-h-[70vh] items-center justify-center px-5 pb-8 pt-6">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <p className="text-lg font-bold">
              {error ?? "الغرفة مش موجودة أو اتقفلت."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                className="tap rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                onClick={() => void loadRoom(true)}
                disabled={loading}
              >
                جرّب تاني
              </button>
              <Link
                href="/home"
                className="tap rounded-2xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700"
              >
                رجوع للرئيسية
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const isOpen = room.status === "open";
  const currentMeetup =
    meetupPoints.find((point) => point.id === room.meetup_point_id) ?? null;
  const expiryMs = new Date(room.expires_at).getTime();
  const countdownText = !Number.isFinite(expiryMs)
    ? "بتقفل بعد —"
    : expiryMs <= now
      ? "انتهت"
      : `بتقفل بعد ${formatCountdown(room.expires_at, now)}`;

  return (
    <main dir="rtl" className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto w-full max-w-2xl px-5 pb-8 pt-6">
        <header className="sticky top-0 z-30 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-500">غرفة التحرك</p>
              <h1 className="mt-1 break-words text-2xl font-black text-slate-950">
                {room.destination_label || "غرفة المشوار"}
              </h1>
            </div>
            <span className="tap inline-flex shrink-0 items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">
              <Clock className="h-4 w-4" />
              {countdownText}
            </span>
          </div>

          <div className="mt-4 flex items-start gap-2 text-sm font-semibold text-slate-600">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#3B82F6]" />
            {currentMeetup ? (
              <span>
                {currentMeetup.name}
                {currentMeetup.landmark_hint
                  ? ` — ${currentMeetup.landmark_hint}`
                  : ""}
              </span>
            ) : (
              <span>لسه ما اتحددتش نقطة التجمع</span>
            )}
          </div>

          {isOpen && isAdmin ? (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              {meetupPoints.map((point) => {
                const selected = point.id === room.meetup_point_id;
                return (
                  <button
                    key={point.id}
                    type="button"
                    disabled={actionPending}
                    onClick={() =>
                      void performAction(async () => {
                        await setRoomMeetup(roomId, point.id);
                        await loadRoom(false);
                      })
                    }
                    className={`tap inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                      selected
                        ? "bg-[#3B82F6] text-white"
                        : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {selected ? <Check className="h-3.5 w-3.5" /> : null}
                    {point.name}
                  </button>
                );
              })}
              {meetupPoints.length === 0 ? (
                <span className="text-xs font-semibold text-slate-400">
                  مفيش نقاط تجمع متاحة دلوقتي.
                </span>
              ) : null}
            </div>
          ) : null}
        </header>

        {error ? (
          <div role="alert" className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
            {error}
          </div>
        ) : null}

        {room.status === "departed" && room.converted_trip_id ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-800">
            <p className="font-bold">الغرفة اتحولت لرحلة وهي في اللوبي.</p>
            <Link
              href={`/trips/${room.converted_trip_id}/lobby`}
              className="tap rounded-2xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white"
            >
              افتح لوبي الرحلة
            </Link>
          </div>
        ) : null}

        {room.status === "expired" || room.status === "cancelled" ? (
          <div className="mt-4 rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm font-bold text-amber-800">
            الغرفة دي اتقفلت.
          </div>
        ) : null}

        {actionError ? (
          <div role="alert" className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
            {actionError}
          </div>
        ) : null}

        {isOpen && !myRole ? (
          <section className="mt-4 rounded-3xl border border-blue-200 bg-blue-50 p-5">
            {role === "guest" ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-bold text-blue-900">
                  لازم تسجّل دخول عشان تنضم للغرفة.
                </p>
                <Link
                  href="/auth"
                  className="tap rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white"
                >
                  سجّل دخول الأول
                </Link>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-bold text-blue-900">
                  إنت مش عضو في الغرفة دي.
                </p>
                <button
                  type="button"
                  disabled={actionPending}
                  onClick={() =>
                    void performAction(async () => {
                      const result = await joinOrCreateRoom(
                        room.destination_label,
                      );
                      // The join RPC returns the caller's open room when they
                      // are already in one — it may be a different room.
                      if (result.room_id && result.room_id !== roomId) {
                        router.push(`/rooms/${result.room_id}`);
                        return;
                      }
                      await loadRoom(false);
                    })
                  }
                  className="tap rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                >
                  انضم للغرفة
                </button>
              </div>
            )}
          </section>
        ) : null}

        <section className="mt-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#3B82F6]" />
            <h2 className="text-xl font-black">الأعضاء</h2>
            <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600">
              {arabicNumber.format(members.length)}
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {members.length === 0 ? (
              <p className="py-3 text-center text-sm font-semibold text-slate-400">
                لسه مفيش أعضاء ظاهرين هنا.
              </p>
            ) : null}

            {members.map((member) => {
              const profile = embeddedProfile(member);
              const verifiedDriver =
                profile?.driver_status === "verified" || member.role === "driver";
              const kickKey = `kick:${member.user_id}`;

              return (
                <div
                  key={member.user_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900">
                      {firstName(profile?.full_name) || "عضو"}
                      {member.user_id === myId ? " (أنت)" : ""}
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-slate-500">
                      {profile?.faculty || "—"}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {member.role === "admin" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                          <Crown className="h-3.5 w-3.5" />
                          مؤسس الغرفة
                        </span>
                      ) : null}
                      {verifiedDriver ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          سائق موثّق
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {isAdmin && member.user_id !== myId ? (
                    <button
                      type="button"
                      disabled={actionPending}
                      onClick={() =>
                        confirmAction(kickKey, async () => {
                          await kickMember(roomId, member.user_id);
                          await loadRoom(false);
                        })
                      }
                      className="tap inline-flex items-center gap-1.5 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 disabled:opacity-50"
                    >
                      <UserX className="h-4 w-4" />
                      {confirming === kickKey ? "تأكيد الطرد؟" : "طرد"}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>

        {role === "driver_verified" && isOpen && isMember ? (
          <section className="mt-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <button
              type="button"
              disabled={actionPending}
              aria-expanded={showOfferForm}
              onClick={() => {
                setShowOfferForm((visible) => !visible);
                setActionError(null);
              }}
              className="tap inline-flex items-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-5 py-2.5 text-sm font-bold text-blue-700 disabled:opacity-50"
            >
              <Car className="h-5 w-5" />
              اعرض عربيتك
            </button>

            {showOfferForm ? (
              <form
                className="mt-4 space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const seats = Number(offerSeats);
                  const price = Number(offerPrice);

                  if (
                    !Number.isInteger(seats) ||
                    seats < 1 ||
                    seats > 6 ||
                    offerPrice.trim() === "" ||
                    !Number.isFinite(price) ||
                    price < 0
                  ) {
                    setActionError("اختار عدد مقاعد من ١ لـ ٦ وسعر صحيح للمقعد.");
                    return;
                  }

                  void performAction(async () => {
                    await postDriverOffer(roomId, seats, price);
                    if (mountedRef.current) {
                      setShowOfferForm(false);
                      setOfferPrice("");
                    }
                    await loadRoom(false);
                  });
                }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs font-bold text-slate-600">
                    عدد المقاعد
                    <input
                      type="number"
                      min={1}
                      max={6}
                      step={1}
                      value={Number.isFinite(offerSeats) ? offerSeats : ""}
                      onChange={(event) => setOfferSeats(event.target.valueAsNumber)}
                      className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-[#3B82F6]"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-600">
                    سعر المقعد بالجنيه
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={offerPrice}
                      onChange={(event) => setOfferPrice(event.target.value)}
                      placeholder="مثلاً ٥٠"
                      className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-[#3B82F6]"
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="tap rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                >
                  ابعت العرض
                </button>
              </form>
            ) : null}
          </section>
        ) : null}

        <section className="mt-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-[#3B82F6]" />
            <h2 className="text-xl font-black">شات الغرفة</h2>
          </div>

          <div
            ref={chatRef}
            className="mt-4 max-h-96 space-y-3 overflow-y-auto rounded-2xl bg-slate-50 p-3"
          >
            {messages.length === 0 ? (
              <p className="py-8 text-center text-sm font-semibold text-slate-400">
                لسه مفيش رسايل هنا.
              </p>
            ) : null}

            {messages.map((message) => {
              const profile = embeddedProfile(message);
              const senderName = firstName(profile?.full_name) || "عضو";

              if (message.kind === "system") {
                return (
                  <p
                    key={message.id}
                    className="px-3 text-center text-xs font-semibold leading-6 text-slate-400"
                  >
                    {message.body}
                  </p>
                );
              }

              if (message.kind === "driver_offer") {
                const offerKey = `offer:${message.id}`;

                return (
                  <article
                    key={message.id}
                    className="rounded-2xl border border-blue-200 bg-blue-50 p-4"
                  >
                    <div className="flex items-center gap-2 font-black text-blue-950">
                      <Car className="h-5 w-5 text-[#3B82F6]" />
                      عرض عربية من {senderName}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-sm font-bold text-blue-800">
                      <span>{formatNullableNumber(message.offer_seats)} مقاعد</span>
                      <span aria-hidden="true">•</span>
                      <span>
                        {formatNullableNumber(message.offer_price_egp)} ج.م للمقعد
                      </span>
                    </div>

                    {isAdmin && isOpen ? (
                      <button
                        type="button"
                        disabled={actionPending}
                        onClick={() =>
                          confirmAction(offerKey, async () => {
                            const tripId = await convertRoomToTrip(
                              roomId,
                              message.id,
                            );
                            router.push(`/trips/${tripId}/lobby`);
                          })
                        }
                        className="tap mt-3 rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                      >
                        {confirming === offerKey
                          ? "تأكيد قبول العرض؟"
                          : "قبول العرض"}
                      </button>
                    ) : null}

                    {!isAdmin ? (
                      <p className="mt-3 text-xs font-semibold text-blue-700">
                        بانتظار موافقة مؤسس الغرفة
                      </p>
                    ) : null}
                  </article>
                );
              }

              const mine = message.sender_id === myId;
              const messageTime = formatMessageTime(message.created_at);

              return (
                <div
                  key={message.id}
                  className={`flex ${mine ? "justify-start" : "justify-end"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 ${
                      mine
                        ? "bg-[#3B82F6] text-white"
                        : "border border-slate-200 bg-white text-slate-800"
                    }`}
                  >
                    <p
                      className={`text-xs font-bold ${
                        mine ? "text-blue-100" : "text-slate-500"
                      }`}
                    >
                      {senderName}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">
                      {message.body}
                    </p>
                    {messageTime ? (
                      <p
                        className={`mt-1 text-[10px] font-semibold ${
                          mine ? "text-blue-100" : "text-slate-400"
                        }`}
                      >
                        {messageTime}
                      </p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          {chatError ? (
            <div role="alert" className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">
              {chatError}
            </div>
          ) : null}

          {!isOpen ? (
            <div className="mt-4 rounded-2xl bg-slate-100 p-4 text-center text-sm font-bold text-slate-500">
              الشات اتقفل — الغرفة دي خلصت.
            </div>
          ) : myRole ? (
            <form
              className="mt-4 flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void sendChat();
              }}
            >
              <input
                type="text"
                value={chatDraft}
                maxLength={500}
                disabled={sending || actionPending}
                onChange={(event) => setChatDraft(event.target.value)}
                placeholder="اكتب رسالة..."
                className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-[#3B82F6] disabled:bg-slate-100"
              />
              <button
                type="submit"
                aria-label="ابعت الرسالة"
                disabled={
                  sending || actionPending || chatDraft.trim().length === 0
                }
                className="tap inline-flex shrink-0 items-center justify-center rounded-2xl bg-[#3B82F6] p-3 text-white disabled:opacity-50"
              >
                <Send className="h-5 w-5" />
              </button>
            </form>
          ) : null}
        </section>

        {isMember && isOpen ? (
          <section className="mt-4 flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row">
            {isAdmin ? (
              <button
                type="button"
                disabled={actionPending}
                onClick={() =>
                  confirmAction("convert", async () => {
                    const tripId = await convertRoomToTrip(roomId, null);
                    router.push(`/trips/${tripId}/lobby`);
                  })
                }
                className="tap flex-1 rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              >
                {confirming === "convert"
                  ? "تأكيد إنكم هتتحركوا؟"
                  : "اتجمعنا وهنتحرك"}
              </button>
            ) : null}

            <button
              type="button"
              disabled={actionPending}
              onClick={() =>
                confirmAction("leave", async () => {
                  await leaveRoom(roomId);
                  router.push("/home");
                })
              }
              className="tap inline-flex flex-1 items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-2.5 text-sm font-bold text-rose-700 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
              {confirming === "leave" ? "تأكيد المغادرة؟" : "مغادرة الغرفة"}
            </button>
          </section>
        ) : null}
      </div>
    </main>
  );
}
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ROOM_DESTINATIONS,
  ROOMS_NOT_READY_MESSAGE,
  formatCountdown,
  joinOrCreateRoom,
  listOpenRooms,
  roomsErrorMessage,
} from "@/lib/rooms";
import { getDb, resolveSignedInUserId } from "@/lib/backend";
import { useUserRole } from "@/lib/useUserRole";
import {
  Clock,
  LogIn,
  MapPin,
  MessagesSquare,
  RefreshCw,
  Users,
} from "lucide-react";

type RoomRow = Awaited<ReturnType<typeof listOpenRooms>>[number];

type ActiveRoom = {
  room_id: string;
  destination_label: string;
  expires_at: string;
};

type JoinedRoom = {
  status?: string | null;
  expires_at?: string | null;
  destination_label?: string | null;
};

type MembershipRow = {
  room_id?: unknown;
  departure_rooms?: JoinedRoom | JoinedRoom[] | null;
};

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

export default function DepartureRoomsCard() {
  const router = useRouter();
  const { role, profile } = useUserRole();
  const mountedRef = useRef(true);

  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [busyZone, setBusyZone] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<ActiveRoom | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const loadRooms = useCallback(async (showLoading: boolean) => {
    if (showLoading && mountedRef.current) setRoomsLoading(true);

    try {
      const nextRooms = await listOpenRooms();
      if (!mountedRef.current) return;
      setRooms(Array.isArray(nextRooms) ? nextRooms : []);
      setRoomsError(null);
    } catch (error) {
      if (!mountedRef.current) return;
      setRooms([]);
      setRoomsError(roomsErrorMessage(error));
    } finally {
      if (mountedRef.current) setRoomsLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void loadRooms(true);

    const interval = window.setInterval(() => {
      void loadRooms(false);
    }, 30_000);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void loadRooms(false);
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [loadRooms]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const detectActiveRoom = async () => {
      setActiveRoom(null);
      if (role === "loading" || role === "guest") return;

      try {
        const db = getDb();
        if (!db) return;

        const myId = await resolveSignedInUserId();
        if (!myId || cancelled) return;

        const { data, error } = await db
          .from("departure_room_members")
          .select(
            "room_id, departure_rooms!inner(status, expires_at, destination_label)",
          )
          .eq("user_id", myId)
          .eq("departure_rooms.status", "open")
          .gt("departure_rooms.expires_at", new Date().toISOString())
          .limit(1);

        if (cancelled || error) return;

        const row = data?.[0] as unknown as MembershipRow | undefined;
        const relation = row?.departure_rooms;
        const details = Array.isArray(relation) ? relation[0] : relation;
        const roomId = row?.room_id;

        if (
          typeof roomId !== "string" ||
          !details ||
          details.status !== "open" ||
          typeof details.destination_label !== "string" ||
          typeof details.expires_at !== "string"
        ) {
          return;
        }

        setActiveRoom({
          room_id: roomId,
          destination_label: details.destination_label,
          expires_at: details.expires_at,
        });
      } catch {
        if (!cancelled) setActiveRoom(null);
      }
    };

    void detectActiveRoom();
    return () => {
      cancelled = true;
    };
  }, [role, profile?.user_id]);

  const handleJoin = async (label: string) => {
    if (busyZone !== null) return;

    setBusyZone(label);
    setRoomsError(null);

    try {
      if (!getDb()) {
        setRoomsError("الباك إند مش متاح دلوقتي.");
        return;
      }

      const result = await joinOrCreateRoom(label);
      if (!result?.room_id) throw new Error("تعذّر فتح الغرفة دلوقتي.");
      router.push(`/rooms/${result.room_id}`);
    } catch (error) {
      if (mountedRef.current) setRoomsError(roomsErrorMessage(error));
    } finally {
      if (mountedRef.current) setBusyZone(null);
    }
  };

  const openRooms = new Map<string, RoomRow>();
  for (const room of rooms) {
    if (
      room &&
      typeof room.destination_label === "string" &&
      typeof room.expires_at === "string"
    ) {
      openRooms.set(room.destination_label, room);
    }
  }

  const featureNotReady = roomsError === ROOMS_NOT_READY_MESSAGE;
  const showSkeleton = roomsLoading && rooms.length === 0 && !roomsError;
  const showBanner =
    activeRoom && role !== "loading" && role !== "guest" ? activeRoom : null;

  return (
    <>
      {showBanner ? (
        <section
          dir="rtl"
          aria-label="غرفتك المفتوحة"
          className="sticky top-2 z-30 rounded-2xl border border-sky-200 bg-sky-50 p-4 shadow-md"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm text-sky-950">
              <p className="font-black">إنت في غرفة مروّحين دلوقتي</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  {showBanner.destination_label}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  بتقفل بعد {formatCountdown(showBanner.expires_at, now)}
                </span>
              </div>
            </div>
            <Link
              href={`/rooms/${showBanner.room_id}`}
              className="tap inline-flex shrink-0 items-center justify-center rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white"
            >
              افتح الغرفة
            </Link>
          </div>
        </section>
      ) : null}

      <section
        dir="rtl"
        aria-labelledby="departure-rooms-title"
        className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <MessagesSquare
                className="h-6 w-6 text-sky-600"
                aria-hidden="true"
              />
              <h2 id="departure-rooms-title" className="text-xl font-black">
                مروّح من الجامعة دلوقتي؟
              </h2>
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              انضم لغرفة منطقتك واتفقوا على نقطة التجمع قبل ما تتحركوا.
            </p>
          </div>
          <button
            type="button"
            aria-label="حدّث الغرف"
            title="حدّث الغرف"
            disabled={roomsLoading}
            onClick={() => void loadRooms(true)}
            className="tap shrink-0 rounded-2xl border border-sky-200 bg-sky-50 p-2.5 text-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 ${roomsLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>

        {featureNotReady ? (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-900">
            {roomsError}
          </div>
        ) : roomsError ? (
          <div
            role="alert"
            className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold leading-6 text-rose-800"
          >
            {roomsError}
          </div>
        ) : null}

        {showSkeleton ? (
          <div className="mt-4 space-y-3" aria-label="بنحمّل الغرف">
            {Array.from({ length: 3 }, (_, index) => (
              <div
                key={index}
                className="h-20 animate-pulse rounded-2xl bg-slate-100"
              />
            ))}
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {ROOM_DESTINATIONS.map((label) => {
              const room = openRooms.get(label);
              const isBusy = busyZone === label;

              return (
                <div
                  key={label}
                  className="flex flex-col gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <MapPin
                        className="h-4 w-4 shrink-0 text-slate-400"
                        aria-hidden="true"
                      />
                      <p className="font-bold text-slate-900">{label}</p>
                    </div>

                    {!featureNotReady ? (
                      room ? (
                        <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold text-slate-600">
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5">
                            <Users className="h-3.5 w-3.5" aria-hidden="true" />
                            {numberFormatter.format(
                              Number.isFinite(room.member_count)
                                ? room.member_count
                                : 0,
                            )}{" "}
                            عضو
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            بتقفل بعد {formatCountdown(room.expires_at, now)}
                          </span>
                        </div>
                      ) : (
                        <p className="mt-1 text-xs font-semibold text-slate-500">
                          لسه مفيش غرفة مفتوحة
                        </p>
                      )
                    ) : null}
                  </div>

                  {role === "guest" ? (
                    <Link
                      href="/auth"
                      className="tap inline-flex w-full shrink-0 items-center justify-center gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm font-bold text-sky-700 sm:w-auto"
                    >
                      <LogIn className="h-4 w-4" aria-hidden="true" />
                      سجّل دخول عشان تنضم
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={featureNotReady || busyZone !== null}
                      onClick={() => void handleJoin(label)}
                      className="tap inline-flex w-full shrink-0 items-center justify-center rounded-2xl bg-[#3B82F6] px-5 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                    >
                      {isBusy
                        ? "بنفتح الغرفة…"
                        : room
                          ? "انضم للغرفة"
                          : "افتح غرفة"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
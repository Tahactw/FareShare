// Departure Rooms — migration 20261210100000_departure_rooms.sql is on main.
// RPC signatures below match that migration exactly (checked 2026-12-10:
// convert_room_to_trip returns a bare UUID scalar, NOT a { trip_id } row).
import { getDb } from "@/lib/backend";

export const ROOM_DESTINATIONS = [
  "مدينة نصر",
  "الكوربة ومصر الجديدة",
  "التجمع الخامس",
  "المعادي",
  "الدقي والزمالك",
  "الرحاب ومدينتي",
] as const;

export const ROOMS_NOT_READY_MESSAGE =
  "غرف المروّحين لسه بتتجهز — جرّب تاني بعد شوية.";

export interface DepartureRoom {
  id: string;
  campus_id: string;
  destination_label: string;
  meetup_point_id: string | null;
  admin_user_id: string;
  status: "open" | "departed" | "expired" | "cancelled";
  expires_at: string;
  converted_trip_id: string | null;
  created_at: string;
}

export interface RoomMemberProfile {
  full_name: string | null;
  faculty: string | null;
  driver_status: string | null;
}

export interface DepartureRoomMember {
  room_id: string;
  user_id: string;
  role: "admin" | "member" | "driver";
  joined_at: string;
  user_profiles?: RoomMemberProfile | RoomMemberProfile[] | null;
}

export interface DepartureRoomMessage {
  id: string;
  room_id: string;
  sender_id: string;
  kind: "user" | "system" | "driver_offer";
  body: string;
  offer_seats: number | null;
  offer_price_egp: number | null;
  created_at: string;
  user_profiles?: RoomMemberProfile | RoomMemberProfile[] | null;
}

export interface OpenRoomRow {
  destination_label: string;
  room_id: string;
  member_count: number;
  expires_at: string;
}

export interface JoinRoomResult {
  room_id: string;
  is_new: boolean;
  your_role: string;
}

const ARABIC_TEXT =
  /[\u0600-\u06FF\u0750-\u077F\u0870-\u089F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function errorFields(error: unknown): {
  code: string | null;
  message: string | null;
} {
  if (error === null || typeof error !== "object") {
    return { code: null, message: null };
  }

  try {
    const candidate = error as { code?: unknown; message?: unknown };
    return {
      code: typeof candidate.code === "string" ? candidate.code : null,
      message:
        typeof candidate.message === "string" ? candidate.message : null,
    };
  } catch {
    return { code: null, message: null };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function singleRecord(value: unknown): Record<string, unknown> | null {
  return asRecord(Array.isArray(value) ? value[0] : value);
}

function requireDb() {
  const db = getDb();
  if (!db) {
    throw new Error("الباك إند مش متاح دلوقتي.");
  }
  return db;
}

export function isMissingFunctionError(error: unknown): boolean {
  try {
    const { code, message } = errorFields(error);
    if (code === "PGRST202") {
      return true;
    }
    if (!message) {
      return false;
    }

    const normalized = message.toLowerCase();
    return (
      normalized.includes("does not exist") ||
      normalized.includes("could not find the function") ||
      normalized.includes("could not find the table") ||
      (normalized.includes("relation") &&
        normalized.includes("does not exist"))
    );
  } catch {
    return false;
  }
}

export function roomsErrorMessage(error: unknown): string {
  if (isMissingFunctionError(error)) {
    return ROOMS_NOT_READY_MESSAGE;
  }

  const { message } = errorFields(error);
  if (message && ARABIC_TEXT.test(message)) {
    return message;
  }

  return "حصلت مشكلة وإحنا بنحمّل الغرفة. جرّب تاني.";
}

export function firstName(fullName: string | null | undefined): string {
  const trimmed = fullName?.trim();
  if (!trimmed) {
    return "عضو في الغرفة";
  }
  return trimmed.split(/\s+/)[0] || "عضو في الغرفة";
}

export function formatCountdown(expiresAt: string, nowMs: number): string {
  const expiresMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) {
    return "—";
  }

  const remainingMs = expiresMs - nowMs;
  if (remainingMs <= 0) {
    return "انتهت";
  }
  if (remainingMs < 60_000) {
    return "أقل من دقيقة";
  }

  const formatter = new Intl.NumberFormat("ar-EG");
  const totalMinutes = Math.ceil(remainingMs / 60_000);

  if (totalMinutes > 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${formatter.format(hours)} ساعة و${formatter.format(minutes)} دقيقة`;
  }

  return `${formatter.format(totalMinutes)} دقيقة`;
}

export async function listOpenRooms(): Promise<OpenRoomRow[]> {
  const db = requireDb();
  const { data, error } = await db.rpc("list_open_rooms");

  if (error) {
    throw new Error(roomsErrorMessage(error));
  }

  const payload: unknown = data;
  if (payload === null || payload === undefined) {
    return [];
  }
  if (!Array.isArray(payload)) {
    return [];
  }

  const rooms: OpenRoomRow[] = [];
  for (const value of payload) {
    const row = asRecord(value);
    if (!row) {
      continue;
    }

    const parsedCount = Number(row.member_count ?? 0);
    rooms.push({
      destination_label:
        typeof row.destination_label === "string"
          ? row.destination_label
          : "",
      room_id: typeof row.room_id === "string" ? row.room_id : "",
      member_count: Number.isFinite(parsedCount) ? parsedCount : 0,
      expires_at: typeof row.expires_at === "string" ? row.expires_at : "",
    });
  }

  return rooms;
}

export async function joinOrCreateRoom(
  destinationLabel: string,
): Promise<JoinRoomResult> {
  const db = requireDb();
  const { data, error } = await db.rpc("join_or_create_room", {
    p_destination_label: destinationLabel,
  });

  if (error) {
    throw new Error(roomsErrorMessage(error));
  }

  const row = singleRecord(data as unknown);
  if (!row || typeof row.room_id !== "string" || !row.room_id) {
    throw new Error("معرفناش نفتح الغرفة دلوقتي.");
  }

  return {
    room_id: row.room_id,
    is_new: Boolean(row.is_new),
    your_role: typeof row.your_role === "string" ? row.your_role : "",
  };
}

export async function leaveRoom(roomId: string): Promise<void> {
  const db = requireDb();
  const { error } = await db.rpc("leave_room", { p_room_id: roomId });

  if (error) {
    throw new Error(roomsErrorMessage(error));
  }
}

export async function setRoomMeetup(
  roomId: string,
  meetupPointId: string,
): Promise<void> {
  const db = requireDb();
  const { error } = await db.rpc("set_room_meetup", {
    p_room_id: roomId,
    p_meetup_point_id: meetupPointId,
  });

  if (error) {
    throw new Error(roomsErrorMessage(error));
  }
}

export async function kickMember(
  roomId: string,
  userId: string,
): Promise<void> {
  const db = requireDb();
  const { error } = await db.rpc("kick_member", {
    p_room_id: roomId,
    p_user_id: userId,
  });

  if (error) {
    throw new Error(roomsErrorMessage(error));
  }
}

export async function postDriverOffer(
  roomId: string,
  seats: number,
  price: number,
): Promise<void> {
  const db = requireDb();
  const { error } = await db.rpc("post_driver_offer", {
    p_room_id: roomId,
    p_seats: seats,
    p_price: price,
  });

  if (error) {
    throw new Error(roomsErrorMessage(error));
  }
}

export async function convertRoomToTrip(
  roomId: string,
  offerMessageId: string | null,
): Promise<string> {
  const db = requireDb();
  const { data, error } = await db.rpc("convert_room_to_trip", {
    p_room_id: roomId,
    p_offer_message_id: offerMessageId,
  });

  if (error) {
    throw new Error(roomsErrorMessage(error));
  }

  // The real migration declares `RETURNS UUID`, so PostgREST returns the
  // trip id as a bare JSON string — not an object with a trip_id field.
  // (The contract draft said "→ trip_id"; the landed migration returns a
  // scalar, so an object-only parse would fail every successful convert.)
  const payload: unknown = data;
  if (typeof payload === "string" && payload) {
    return payload;
  }

  const row = singleRecord(payload);
  if (row) {
    const candidate =
      row.trip_id ?? row.convert_room_to_trip ?? row.id ?? null;
    if (typeof candidate === "string" && candidate) {
      return candidate;
    }
  }

  throw new Error("معرفناش نحوّل الغرفة لرحلة دلوقتي.");
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// PostgREST may deliver NUMERIC/INT columns as strings; coerce the offer
// numbers so the offer card never renders "—" for a real price/seat count.
export function normalizeRoomMessage(
  message: DepartureRoomMessage,
): DepartureRoomMessage {
  return {
    ...message,
    offer_seats: toNullableNumber(message.offer_seats),
    offer_price_egp: toNullableNumber(message.offer_price_egp),
  };
}

export function embeddedProfile(row: {
  user_profiles?: RoomMemberProfile | RoomMemberProfile[] | null;
}): RoomMemberProfile | null {
  const profile = row.user_profiles;
  if (Array.isArray(profile)) {
    return profile[0] ?? null;
  }
  return profile ?? null;
}
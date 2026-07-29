import { supabase } from "@/integrations/supabase/client";
import type { RoomSummary } from "@/types";

export async function ensureAnonSession(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user?.id) return data.session.user.id;

  const { data: signed, error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error(error.message);
  return signed.user?.id ?? null;
}

export async function createRoom(name: string, password: string): Promise<string> {
  const { data, error } = await supabase.rpc("create_room", {
    p_name: name,
    p_password: password,
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("The room could not be created.");
  return data as string;
}

export async function joinRoom(roomId: string, password: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("join_room", {
    p_room_id: roomId,
    p_password: password,
  });
  if (error) throw new Error(error.message);
  return data === true;
}

export async function listMyRooms(): Promise<RoomSummary[]> {
  const { data, error } = await supabase
    .from("room_members")
    .select("room_id, joined_at, rooms(id, name, admin_user_id)")
    .order("joined_at", { ascending: true });

  if (error) throw new Error(error.message);

  return (data ?? [])
    .map((row) => {
      const room = row.rooms as { id: string; name: string | null; admin_user_id: string | null } | null;
      if (!room) return null;
      return { id: room.id, name: room.name ?? room.id, admin_user_id: room.admin_user_id };
    })
    .filter((row): row is RoomSummary => row !== null);
}

export async function getRoom(roomId: string): Promise<RoomSummary | null> {
  const { data, error } = await supabase
    .from("rooms")
    .select("id, name, admin_user_id")
    .eq("id", roomId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;
  return { id: data.id, name: data.name ?? data.id, admin_user_id: data.admin_user_id };
}

export async function deleteRoom(roomId: string): Promise<void> {
  const { error } = await supabase.from("rooms").delete().eq("id", roomId);
  if (error) throw new Error(error.message);
}

export async function clearRoomMessages(roomId: string): Promise<void> {
  const { error } = await supabase.from("messages").delete().eq("room_id", roomId);
  if (error) throw new Error(error.message);
}

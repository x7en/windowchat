import { supabase } from "@/integrations/supabase/client";
import type { RoomSummary } from "@/types";

export async function ensureAnonSession(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user?.id) return data.session.user.id;

  const { data: signed, error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error(error.message);
  return signed.user?.id ?? null;
}

export async function createRoom(
  name: string,
  password: string,
  recoveryPhrase: string,
): Promise<string> {
  const { data, error } = await supabase.rpc("create_room", {
    p_name: name,
    p_password: password,
    p_recovery_phrase: recoveryPhrase,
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

export async function reclaimAdmin(roomId: string, recoveryPhrase: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("reclaim_admin", {
    p_room_id: roomId,
    p_recovery_phrase: recoveryPhrase,
  });
  if (error) throw new Error(error.message);
  return data === true;
}

export async function listMyRooms(): Promise<RoomSummary[]> {
  const { data: session } = await supabase.auth.getSession();
  const myId = session.session?.user?.id ?? null;
  if (!myId) return [];

  const { data, error } = await supabase
    .from("room_members")
    .select("room_id, joined_at, last_read_at, rooms(id, name, admin_user_id)")
    .eq("user_id", myId)
    .order("joined_at", { ascending: true });

  if (error) throw new Error(error.message);

  const rows = (data ?? [])
    .map((row) => {
      const room = row.rooms as {
        id: string;
        name: string | null;
        admin_user_id: string | null;
      } | null;
      if (!room) return null;
      return {
        id: room.id,
        name: room.name ?? room.id,
        admin_user_id: room.admin_user_id,
        last_read_at: row.last_read_at as string,
      };
    })
    .filter((row): row is RoomSummary & { last_read_at: string } => row !== null);

  const withUnread = await Promise.all(
    rows.map(async (row) => {
      const { count } = await supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("room_id", row.id)
        .gt("created_at", row.last_read_at);
      return { ...row, unread: count ?? 0 };
    }),
  );

  return withUnread;
}

export async function getRoom(roomId: string): Promise<RoomSummary | null> {
  const { data, error } = await supabase
    .from("rooms_public")
    .select("id, name, admin_user_id")
    .eq("id", roomId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data?.id) return null;
  return { id: data.id, name: data.name ?? data.id, admin_user_id: data.admin_user_id };
}

export async function markRoomRead(roomId: string): Promise<void> {
  const { data: session } = await supabase.auth.getSession();
  const myId = session.session?.user?.id;
  if (!myId) return;
  await supabase
    .from("room_members")
    .update({ last_read_at: new Date().toISOString() })
    .eq("room_id", roomId)
    .eq("user_id", myId);
}

export async function fetchOtherMembersLastRead(roomId: string): Promise<string | null> {
  const { data: session } = await supabase.auth.getSession();
  const myId = session.session?.user?.id ?? null;

  const { data, error } = await supabase
    .from("room_members")
    .select("user_id, last_read_at")
    .eq("room_id", roomId);

  if (error) return null;

  const others = (data ?? []).filter((row) => row.user_id !== myId);
  if (others.length === 0) return null;

  return others.reduce<string>(
    (latest, row) => (row.last_read_at > latest ? (row.last_read_at as string) : latest),
    others[0].last_read_at as string,
  );
}

// Storage rows deleted through SQL only orphan the underlying files, so the
// bucket must be emptied via the Storage API *before* the database delete,
// while the admin still has a room_members row granting storage access.
async function purgeRoomMedia(roomId: string): Promise<void> {
  const paths: string[] = [];
  let offset = 0;

  for (;;) {
    const { data, error } = await supabase.storage
      .from("chat-media")
      .list(roomId, { limit: 100, offset });
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    for (const item of batch) paths.push(`${roomId}/${item.name}`);
    if (batch.length < 100) break;
    offset += batch.length;
  }

  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await supabase.storage.from("chat-media").remove(paths.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
}

export async function deleteRoom(roomId: string): Promise<void> {
  await purgeRoomMedia(roomId);
  const { error } = await supabase.from("rooms").delete().eq("id", roomId);
  if (error) throw new Error(error.message);
}

export async function clearRoomMessages(roomId: string): Promise<void> {
  await purgeRoomMedia(roomId);
  const { error } = await supabase.from("messages").delete().eq("room_id", roomId);
  if (error) throw new Error(error.message);
}

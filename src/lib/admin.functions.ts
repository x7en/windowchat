import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  getAdminSession,
  passcodeMatches,
  requireAdmin,
} from "@/lib/adminSession.server";

const attempts = new Map<string, { count: number; first: number }>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.first > 10 * 60 * 1000) {
    attempts.set(key, { count: 1, first: now });
    return false;
  }
  entry.count += 1;
  return entry.count > 8;
}

export const unlockAdmin = createServerFn({ method: "POST" })
  .inputValidator((data: { passcode: string }) =>
    z.object({ passcode: z.string().min(1).max(512) }).parse(data),
  )
  .handler(async ({ data }) => {
    const expected = process.env["ADMIN_PASSCODE"];
    if (!expected) return { ok: false as const };
    if (rateLimited("global")) return { ok: false as const };
    if (!passcodeMatches(data.passcode, expected)) return { ok: false as const };
    const session = await getAdminSession();
    await session.update({ unlocked: true });
    return { ok: true as const };
  });

export const lockAdmin = createServerFn({ method: "POST" }).handler(async () => {
  const session = await getAdminSession();
  await session.clear();
  return { ok: true as const };
});

export const isAdminUnlocked = createServerFn({ method: "GET" }).handler(async () => {
  const session = await getAdminSession();
  return { unlocked: session.data.unlocked === true };
});

export interface AdminRoomRow {
  id: string;
  name: string;
  created_at: string;
  members: number;
  messages: number;
  mediaBytes: number;
  lastActivity: string | null;
}

export interface AdminStats {
  totals: {
    rooms: number;
    messages: number;
    members: number;
    users: number;
    anonUsers: number;
    mediaBytes: number;
  };
  rooms: AdminRoomRow[];
}

async function listRoomFiles(
  storage: { list: (p: string, o: { limit: number; offset: number }) => Promise<any> },
  roomId: string,
): Promise<{ paths: string[]; bytes: number }> {
  const paths: string[] = [];
  let bytes = 0;
  let offset = 0;
  for (;;) {
    const { data, error } = await storage.list(roomId, { limit: 100, offset });
    if (error) break;
    const batch = (data ?? []) as Array<{ name: string; metadata?: { size?: number } | null }>;
    for (const item of batch) {
      paths.push(`${roomId}/${item.name}`);
      bytes += item.metadata?.size ?? 0;
    }
    if (batch.length < 100) break;
    offset += batch.length;
  }
  return { paths, bytes };
}

export const getAdminStats = createServerFn({ method: "GET" }).handler(async (): Promise<AdminStats> => {
  await requireAdmin();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const [{ data: rooms }, { data: members }, { data: messages }] = await Promise.all([
    supabaseAdmin.from("rooms").select("id, name, created_at"),
    supabaseAdmin.from("room_members").select("room_id, user_id"),
    supabaseAdmin.from("messages").select("room_id, created_at"),
  ]);

  const memberCount = new Map<string, number>();
  for (const row of members ?? []) {
    memberCount.set(row.room_id, (memberCount.get(row.room_id) ?? 0) + 1);
  }
  const messageCount = new Map<string, number>();
  const lastActivity = new Map<string, string>();
  for (const row of messages ?? []) {
    messageCount.set(row.room_id, (messageCount.get(row.room_id) ?? 0) + 1);
    const prev = lastActivity.get(row.room_id);
    if (!prev || row.created_at > prev) lastActivity.set(row.room_id, row.created_at);
  }

  const storage = supabaseAdmin.storage.from("chat-media");
  const rows: AdminRoomRow[] = [];
  let mediaTotal = 0;
  for (const room of rooms ?? []) {
    const { bytes } = await listRoomFiles(storage as any, room.id);
    mediaTotal += bytes;
    rows.push({
      id: room.id,
      name: room.name ?? room.id,
      created_at: room.created_at,
      members: memberCount.get(room.id) ?? 0,
      messages: messageCount.get(room.id) ?? 0,
      mediaBytes: bytes,
      lastActivity: lastActivity.get(room.id) ?? null,
    });
  }
  rows.sort((a, b) => (b.lastActivity ?? b.created_at).localeCompare(a.lastActivity ?? a.created_at));

  let users = 0;
  let anonUsers = 0;
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) break;
    const batch = data?.users ?? [];
    users += batch.length;
    anonUsers += batch.filter((u) => u.is_anonymous === true || !u.email).length;
    if (batch.length < 1000) break;
  }

  return {
    totals: {
      rooms: rows.length,
      messages: (messages ?? []).length,
      members: (members ?? []).length,
      users,
      anonUsers,
      mediaBytes: mediaTotal,
    },
    rooms: rows,
  };
});

async function purgeMediaFor(roomIds: string[]) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const storage = supabaseAdmin.storage.from("chat-media");
  for (const roomId of roomIds) {
    const { paths } = await listRoomFiles(storage as any, roomId);
    for (let i = 0; i < paths.length; i += 100) {
      await storage.remove(paths.slice(i, i + 100));
    }
  }
}

async function deleteRooms(roomIds: string[]) {
  if (roomIds.length === 0) return { rooms: 0 };
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await purgeMediaFor(roomIds);
  await supabaseAdmin.from("messages").delete().in("room_id", roomIds);
  await supabaseAdmin.from("room_members").delete().in("room_id", roomIds);
  await supabaseAdmin.from("rooms").delete().in("id", roomIds);
  return { rooms: roomIds.length };
}

export const purgeRoom = createServerFn({ method: "POST" })
  .inputValidator((data: { roomId: string }) =>
    z.object({ roomId: z.string().min(1).max(200) }).parse(data),
  )
  .handler(async ({ data }) => {
    await requireAdmin();
    return deleteRooms([data.roomId]);
  });

export const purgeRoomMessages = createServerFn({ method: "POST" })
  .inputValidator((data: { roomId: string }) =>
    z.object({ roomId: z.string().min(1).max(200) }).parse(data),
  )
  .handler(async ({ data }) => {
    await requireAdmin();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await purgeMediaFor([data.roomId]);
    const { count } = await supabaseAdmin
      .from("messages")
      .delete({ count: "exact" })
      .eq("room_id", data.roomId);
    return { messages: count ?? 0 };
  });

export const purgeByAge = createServerFn({ method: "POST" })
  .inputValidator((data: { days: number; preview?: boolean }) =>
    z.object({ days: z.number().int().min(1).max(3650), preview: z.boolean().optional() }).parse(data),
  )
  .handler(async ({ data }) => {
    await requireAdmin();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cutoff = new Date(Date.now() - data.days * 24 * 60 * 60 * 1000).toISOString();
    const { count } = await supabaseAdmin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .lt("created_at", cutoff);
    if (data.preview) return { matched: count ?? 0, deleted: 0 };
    await supabaseAdmin.from("messages").delete().lt("created_at", cutoff);
    return { matched: count ?? 0, deleted: count ?? 0 };
  });

export const purgeOrphans = createServerFn({ method: "POST" }).handler(async () => {
  await requireAdmin();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const [{ data: rooms }, { data: messages }, { data: members }] = await Promise.all([
    supabaseAdmin.from("rooms").select("id"),
    supabaseAdmin.from("messages").select("room_id"),
    supabaseAdmin.from("room_members").select("room_id, user_id"),
  ]);

  const withMessages = new Set((messages ?? []).map((m) => m.room_id));
  const emptyRooms = (rooms ?? []).map((r) => r.id).filter((id) => !withMessages.has(id));
  await deleteRooms(emptyRooms);

  const stillMembers = new Set(
    (members ?? []).filter((m) => !emptyRooms.includes(m.room_id)).map((m) => m.user_id),
  );

  let removedUsers = 0;
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) break;
    const batch = data?.users ?? [];
    for (const user of batch) {
      const anonymous = user.is_anonymous === true || !user.email;
      if (anonymous && !stillMembers.has(user.id)) {
        const { error: delError } = await supabaseAdmin.auth.admin.deleteUser(user.id);
        if (!delError) removedUsers += 1;
      }
    }
    if (batch.length < 1000) break;
  }

  return { rooms: emptyRooms.length, users: removedUsers };
});

export const purgeAll = createServerFn({ method: "POST" }).handler(async () => {
  await requireAdmin();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: rooms } = await supabaseAdmin.from("rooms").select("id");
  const ids = (rooms ?? []).map((r) => r.id);
  await deleteRooms(ids);
  return { rooms: ids.length };
});

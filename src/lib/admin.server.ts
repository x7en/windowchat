import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  measured,
  parseNumeric,
  type AdminMetrics,
} from "@/lib/adminMetrics";

const attempts = new Map<string, { count: number; first: number }>();

export function rateLimited(key: string): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.first > 10 * 60 * 1000) {
    attempts.set(key, { count: 1, first: now });
    return false;
  }
  entry.count += 1;
  return entry.count > 8;
}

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

function bucket() {
  return supabaseAdmin.storage.from("chat-media");
}

async function listRoomFiles(roomId: string): Promise<{ paths: string[]; bytes: number }> {
  const paths: string[] = [];
  let bytes = 0;
  let offset = 0;
  for (;;) {
    const { data, error } = await bucket().list(roomId, { limit: 100, offset });
    if (error) break;
    const batch = data ?? [];
    for (const item of batch) {
      paths.push(`${roomId}/${item.name}`);
      bytes += (item.metadata as { size?: number } | null)?.size ?? 0;
    }
    if (batch.length < 100) break;
    offset += batch.length;
  }
  return { paths, bytes };
}

async function listAllUsers() {
  const all: Array<{ id: string; email?: string | null; is_anonymous?: boolean }> = [];
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) break;
    const batch = data?.users ?? [];
    all.push(...batch);
    if (batch.length < 1000) break;
  }
  return all;
}

export async function collectStats(): Promise<AdminStats> {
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

  const rows: AdminRoomRow[] = [];
  let mediaTotal = 0;
  for (const room of rooms ?? []) {
    const { bytes } = await listRoomFiles(room.id);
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
  rows.sort((a, b) =>
    (b.lastActivity ?? b.created_at).localeCompare(a.lastActivity ?? a.created_at),
  );

  const users = await listAllUsers();

  return {
    totals: {
      rooms: rows.length,
      messages: (messages ?? []).length,
      members: (members ?? []).length,
      users: users.length,
      anonUsers: users.filter((u) => u.is_anonymous === true || !u.email).length,
      mediaBytes: mediaTotal,
    },
    rooms: rows,
  };
}

export async function purgeMediaFor(roomIds: string[]): Promise<void> {
  for (const roomId of roomIds) {
    const { paths } = await listRoomFiles(roomId);
    for (let i = 0; i < paths.length; i += 100) {
      await bucket().remove(paths.slice(i, i + 100));
    }
  }
}

export async function deleteRooms(roomIds: string[]): Promise<{ rooms: number }> {
  if (roomIds.length === 0) return { rooms: 0 };
  await purgeMediaFor(roomIds);
  await supabaseAdmin.from("messages").delete().in("room_id", roomIds);
  await supabaseAdmin.from("room_members").delete().in("room_id", roomIds);
  await supabaseAdmin.from("rooms").delete().in("id", roomIds);
  return { rooms: roomIds.length };
}

export async function clearMessagesFor(roomId: string): Promise<{ messages: number }> {
  await purgeMediaFor([roomId]);
  const { count } = await supabaseAdmin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("room_id", roomId);
  await supabaseAdmin.from("messages").delete().eq("room_id", roomId);
  return { messages: count ?? 0 };
}

export async function purgeOlderThan(
  days: number,
  preview: boolean,
): Promise<{ matched: number; deleted: number }> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { count } = await supabaseAdmin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .lt("created_at", cutoff);
  if (preview) return { matched: count ?? 0, deleted: 0 };
  await supabaseAdmin.from("messages").delete().lt("created_at", cutoff);
  return { matched: count ?? 0, deleted: count ?? 0 };
}

export async function purgeOrphanData(): Promise<{ rooms: number; users: number }> {
  const [{ data: rooms }, { data: messages }, { data: members }] = await Promise.all([
    supabaseAdmin.from("rooms").select("id"),
    supabaseAdmin.from("messages").select("room_id"),
    supabaseAdmin.from("room_members").select("room_id, user_id"),
  ]);

  const withMessages = new Set((messages ?? []).map((m) => m.room_id));
  const emptyRooms = (rooms ?? []).map((r) => r.id).filter((id) => !withMessages.has(id));
  await deleteRooms(emptyRooms);

  const emptySet = new Set(emptyRooms);
  const stillMembers = new Set(
    (members ?? []).filter((m) => !emptySet.has(m.room_id)).map((m) => m.user_id),
  );

  let removedUsers = 0;
  for (const user of await listAllUsers()) {
    const anonymous = user.is_anonymous === true || !user.email;
    if (anonymous && !stillMembers.has(user.id)) {
      const { error } = await supabaseAdmin.auth.admin.deleteUser(user.id);
      if (!error) removedUsers += 1;
    }
  }

  return { rooms: emptyRooms.length, users: removedUsers };
}

export async function purgeEverything(): Promise<{ rooms: number }> {
  const { data: rooms } = await supabaseAdmin.from("rooms").select("id");
  return deleteRooms((rooms ?? []).map((r) => r.id));
}

/**
 * Infrastructure numbers for the owner console.
 *
 * Database figures come from PostgreSQL's own statistics, storage figures from
 * the storage schema, and runtime figures from this process. Anything that
 * belongs to the host machine or the plan quota is reported as unavailable
 * rather than guessed at.
 */
export interface MetricsClient {
  rpc(fn: string): PromiseLike<{ data: unknown }>;
}

export async function collectMetrics(client: MetricsClient): Promise<AdminMetrics> {
  const [sizeRow, activityRow, statRow, roomRow, avatarRow, unattributedRow, objectsRow] =
    await Promise.all([
      client.rpc("site_admin_db_size"),
      client.rpc("site_admin_connections"),
      client.rpc("site_admin_stats"),
      client.rpc("site_admin_storage_by_room"),
      client.rpc("site_admin_avatar_usage"),
      client.rpc("site_admin_unattributed_usage"),
      client.rpc("site_admin_object_count"),
    ]);

  const first = <T>(result: { data: unknown }): Record<string, unknown> | null => {
    const rows = result.data as Array<Record<string, unknown>> | null;
    return rows && rows.length > 0 ? rows[0] : null;
  };

  const size = first(sizeRow);
  const activity = first(activityRow);
  const stat = first(statRow);
  const avatar = first(avatarRow);
  const unattributed = first(unattributedRow);
  const objects = first(objectsRow);
  const rooms = (roomRow.data as Array<Record<string, unknown>> | null) ?? [];

  const perRoom = rooms.map((row) => ({
    roomId: String(row.room_id),
    fileCount: parseNumeric(row.file_count) ?? 0,
    bytes: parseNumeric(row.bytes) ?? 0,
  }));

  const roomBytes = perRoom.reduce((sum, row) => sum + row.bytes, 0);
  const avatarBytes = parseNumeric(avatar?.bytes) ?? 0;
  const strayBytes = parseNumeric(unattributed?.bytes) ?? 0;

  const memory = process.memoryUsage();
  const cpu = process.cpuUsage();

  return {
    database: {
      bytes: measured(size?.bytes),
      connections: measured(activity?.connections),
      maxConnections: measured(activity?.max_connections),
      cacheHitPercent: measured(stat?.cache_hit_pct),
      commits: measured(stat?.commits),
      uptimeHours: measured(stat?.uptime_hours),
    },
    storage: {
      totalBytes: measured(roomBytes + avatarBytes + strayBytes),
      fileCount: measured(
        perRoom.reduce((sum, row) => sum + row.fileCount, 0) +
          (parseNumeric(avatar?.file_count) ?? 0) +
          (parseNumeric(unattributed?.file_count) ?? 0),
      ),
      objectCount: measured(objects?.objects),
      perRoom,
    },
    runtime: {
      heapUsedBytes: { status: "ok", value: memory.heapUsed },
      heapTotalBytes: { status: "ok", value: memory.heapTotal },
      rssBytes: { status: "ok", value: memory.rss },
      cpuUserMs: { status: "ok", value: cpu.user / 1000 },
      cpuSystemMs: { status: "ok", value: cpu.system / 1000 },
      uptimeSeconds: { status: "ok", value: process.uptime() },
      nodeVersion: process.version,
    },
    unavailable: [
      {
        label: "Host CPU",
        reason:
          "Serverless functions and hosted databases do not expose the host's CPU to application code.",
      },
      {
        label: "Host RAM",
        reason:
          "Likewise the machine's total and free memory are not readable from a request. The panel shows this function's own heap instead.",
      },
      {
        label: "Plan quota",
        reason:
          "The database, storage and transfer limits of your Supabase plan are not exposed through the SQL API. Check the Supabase dashboard for those.",
      },
      {
        label: "Paused or sleeping project",
        reason:
          "A free Supabase project pauses after about 7 days of inactivity; this panel can only report while it is running.",
      },
    ],
    generatedAt: new Date().toISOString(),
  };
}

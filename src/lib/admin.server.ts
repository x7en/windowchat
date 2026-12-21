import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { measured, parseNumeric, type AdminMetrics } from "@/lib/adminMetrics";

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

// L-4: Track storage deletion failures so callers can report them.
export interface PurgeResult {
  deletedPaths: number;
  failedPaths: string[];
}

export async function purgeMediaFor(roomIds: string[]): Promise<PurgeResult> {
  const failedPaths: string[] = [];
  let deletedPaths = 0;
  for (const roomId of roomIds) {
    const { paths } = await listRoomFiles(roomId);
    for (let i = 0; i < paths.length; i += 100) {
      const batch = paths.slice(i, i + 100);
      const { error } = await bucket().remove(batch);
      if (error) {
        // L-4: Retry once, then record failures.
        const retry = await bucket().remove(batch);
        if (retry.error) {
          failedPaths.push(...batch);
        } else {
          deletedPaths += batch.length;
        }
      } else {
        deletedPaths += batch.length;
      }
    }
  }
  return { deletedPaths, failedPaths };
}

/** Deletes specific storage objects (used after key rotation to remove
 *  the old encrypted media files once their replacements are uploaded). */
export async function purgeMediaPaths(paths: string[]): Promise<PurgeResult> {
  const failedPaths: string[] = [];
  let deletedPaths = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const { error } = await bucket().remove(batch);
    if (error) {
      const retry = await bucket().remove(batch);
      if (retry.error) {
        failedPaths.push(...batch);
      } else {
        deletedPaths += batch.length;
      }
    } else {
      deletedPaths += batch.length;
    }
  }
  return { deletedPaths, failedPaths };
}

export async function deleteRooms(
  roomIds: string[],
): Promise<{ rooms: number; mediaFailures: string[] }> {
  if (roomIds.length === 0) return { rooms: 0, mediaFailures: [] };
  // L-4: Delete storage objects BEFORE the room row, so orphaned files
  // can still be listed by room id. If the room row is deleted first,
  // listRoomFiles can't find the folder.
  const purge = await purgeMediaFor(roomIds);
  // Delete the room row and dependent rows. Even if some media files
  // failed to delete, proceed with the database cleanup — the orphaned
  // files are reported in mediaFailures for manual follow-up.
  const msgRes = await supabaseAdmin.from("messages").delete().in("room_id", roomIds);
  const memberRes = await supabaseAdmin.from("room_members").delete().in("room_id", roomIds);
  const roomRes = await supabaseAdmin.from("rooms").delete().in("id", roomIds);
  // Log any database errors but don't throw — partial cleanup is better
  // than no cleanup. The caller sees the room count.
  if (msgRes.error || memberRes.error || roomRes.error) {
    console.error("[deleteRooms] database errors:", {
      messages: msgRes.error?.message,
      members: memberRes.error?.message,
      rooms: roomRes.error?.message,
    });
  }
  return { rooms: roomIds.length, mediaFailures: purge.failedPaths };
}

export async function clearMessagesFor(
  roomId: string,
): Promise<{ messages: number; mediaFailures: string[] }> {
  const purge = await purgeMediaFor([roomId]);
  const { count } = await supabaseAdmin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("room_id", roomId);
  const { error } = await supabaseAdmin.from("messages").delete().eq("room_id", roomId);
  if (error) {
    console.error("[clearMessagesFor] database error:", error.message);
  }
  return { messages: count ?? 0, mediaFailures: purge.failedPaths };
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

  const first = (result: { data: unknown }): Record<string, unknown> | null => {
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
    unavailable: [
      {
        label: "Host CPU",
        reason:
          "Serverless functions and hosted databases do not expose the host's CPU to application code.",
      },
      {
        label: "Host RAM",
        reason: "The host machine's total and free memory are not readable from a request.",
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

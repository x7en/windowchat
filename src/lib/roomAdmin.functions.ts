import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const roomInput = (data: { roomId: string }) =>
  z.object({ roomId: z.string().min(1).max(200) }).parse(data);

// Room admins: storage is always emptied before the database rows are removed,
// so no media file is ever orphaned against the storage quota.
export const adminDeleteRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(roomInput)
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    const { deleteRooms } = await import("@/lib/admin.server");
    return deleteRooms([data.roomId]);
  });

export const adminClearRoomMessages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(roomInput)
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    const { clearMessagesFor } = await import("@/lib/admin.server");
    return clearMessagesFor(data.roomId);
  });

// Removes old encrypted media files left behind after a key rotation. The new
// files are already uploaded by the client; this cleans up the orphans using
// the service role because the client has no storage DELETE grant.
export const adminPurgeMediaPaths = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (data: { roomId: string; paths: string[] }) =>
      z
        .object({
          roomId: z.string().min(1).max(200),
          paths: z.array(z.string().min(1).max(500)).min(0).max(1000),
        })
        .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    // Only delete paths inside this room's own folder.
    const safe = data.paths.filter((p) => p.startsWith(`${data.roomId}/`));
    if (safe.length > 0) {
      const { purgeMediaPaths } = await import("@/lib/admin.server");
      await purgeMediaPaths(safe);
    }
    return { ok: true as const, purged: safe.length };
  });

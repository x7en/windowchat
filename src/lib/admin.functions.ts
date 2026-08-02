import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getAdminSession, passcodeMatches, requireAdmin } from "@/lib/adminSession.server";

export type { AdminRoomRow, AdminStats } from "@/lib/admin.server";

export const unlockAdmin = createServerFn({ method: "POST" })
  .inputValidator((data: { passcode: string }) =>
    z.object({ passcode: z.string().min(1).max(512) }).parse(data),
  )
  .handler(async ({ data }) => {
    const { rateLimited } = await import("@/lib/admin.server");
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

export const getAdminStats = createServerFn({ method: "GET" }).handler(async () => {
  await requireAdmin();
  const { collectStats } = await import("@/lib/admin.server");
  return collectStats();
});

export const purgeRoom = createServerFn({ method: "POST" })
  .inputValidator((data: { roomId: string }) =>
    z.object({ roomId: z.string().min(1).max(200) }).parse(data),
  )
  .handler(async ({ data }) => {
    await requireAdmin();
    const { deleteRooms } = await import("@/lib/admin.server");
    return deleteRooms([data.roomId]);
  });

export const purgeRoomMessages = createServerFn({ method: "POST" })
  .inputValidator((data: { roomId: string }) =>
    z.object({ roomId: z.string().min(1).max(200) }).parse(data),
  )
  .handler(async ({ data }) => {
    await requireAdmin();
    const { clearMessagesFor } = await import("@/lib/admin.server");
    return clearMessagesFor(data.roomId);
  });

export const purgeByAge = createServerFn({ method: "POST" })
  .inputValidator((data: { days: number; preview?: boolean }) =>
    z
      .object({ days: z.number().int().min(1).max(3650), preview: z.boolean().optional() })
      .parse(data),
  )
  .handler(async ({ data }) => {
    await requireAdmin();
    const { purgeOlderThan } = await import("@/lib/admin.server");
    return purgeOlderThan(data.days, data.preview === true);
  });

export const purgeOrphans = createServerFn({ method: "POST" }).handler(async () => {
  await requireAdmin();
  const { purgeOrphanData } = await import("@/lib/admin.server");
  return purgeOrphanData();
});

export const purgeAll = createServerFn({ method: "POST" }).handler(async () => {
  await requireAdmin();
  const { purgeEverything } = await import("@/lib/admin.server");
  return purgeEverything();
});

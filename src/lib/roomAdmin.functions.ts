import { friendlyError } from "@/lib/errors";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const roomInput = (data: { roomId: string }) =>
  z.object({ roomId: z.string().min(1).max(200) }).parse(data);

// ── Site admin (POLARIS dashboard) ────────────────────────────────
// These functions power the POLARIS admin dashboard. They call SQL
// functions gated by is_site_admin_user(), which checks membership in
// any room flagged is_site_admin = true.

export interface SiteAdminRoomRow {
  roomId: string;
  roomCode: string;
  roomName: string;
  members: number;
  messages: number;
  lastActivity: string | null;
}

export const siteAdminRooms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SiteAdminRoomRow[]> => {
    const { data, error } = await context.supabase.rpc("site_admin_list_rooms");
    if (error) throw friendlyError(error, "Something went wrong. Please try again.");
    return (data ?? []).map((row) => ({
      roomId: row.room_id,
      roomCode: row.room_code ?? "",
      roomName: row.room_name ?? row.room_id,
      members: Number(row.member_count ?? 0),
      messages: Number(row.message_count ?? 0),
      lastActivity: row.last_activity ?? null,
    }));
  });

export const siteAdminRemoveRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(roomInput)
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_site_admin_user", {});
    if (allowed !== true) throw new Error("Not authorized");
    // Storage first, then the rows — same order as every other purge path.
    const { purgeMediaFor } = await import("@/lib/admin.server");
    const purge = await purgeMediaFor([data.roomId]);
    const { error } = await context.supabase.rpc("site_admin_delete_room", {
      p_room_id: data.roomId,
    });
    if (error) throw friendlyError(error, "Something went wrong. Please try again.");
    return { ok: true as const, mediaFailures: purge.failedPaths };
  });

export const siteAdminMetrics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: allowed } = await context.supabase.rpc("is_site_admin_user", {});
    if (allowed !== true) throw new Error("Not authorized");
    const { collectMetrics } = await import("@/lib/admin.server");
    // The caller's client, not the service role: these functions are gated on
    // auth.uid(), which the admin client does not carry.
    return collectMetrics(context.supabase);
  });

// Preview how many users would be cleaned up by the auto-deletion.
export const siteAdminInactiveCount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { days?: number }) =>
    z.object({ days: z.number().int().min(1).max(3650).default(90) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_site_admin_user", {});
    if (allowed !== true) throw new Error("Not authorized");
    const { data: result, error } = await context.supabase.rpc("get_inactive_user_count", {
      p_days: data.days,
    });
    if (error) throw friendlyError(error, "Something went wrong. Please try again.");
    const row = (result ?? [])[0] ?? {};
    return {
      inactiveProfiles: Number(row.inactive_profiles ?? 0),
      recycledTagsAvailable: Number(row.recycled_tags_available ?? 0),
    };
  });

// Manually trigger the auto-deletion cleanup.
// H-1: dry-run is the default — the dashboard shows the count first,
// then the admin must confirm before any deletion happens.
export const siteAdminCleanupInactive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { days?: number; dryRun?: boolean; sessionId?: string }) =>
    z
      .object({
        days: z.number().int().min(30).max(3650).default(90),
        dryRun: z.boolean().default(true),
        sessionId: z.string().uuid().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_site_admin_user", {});
    if (allowed !== true) throw new Error("Not authorized");
    const { data: result, error } = await context.supabase.rpc("cleanup_inactive_users", {
      p_days: data.days,
      p_dry_run: data.dryRun,
      p_session_id: data.sessionId ?? null,
    });
    if (error) throw friendlyError(error, "Something went wrong. Please try again.");
    const row = (result ?? [])[0] ?? {};
    return {
      deletedCount: Number(row.deleted_count ?? 0),
      recycledTags: Number(row.recycled_tags ?? 0),
      markedCount: Number(row.marked_count ?? 0),
      dryRun: Boolean(row.dry_run ?? true),
    };
  });

// ── Room admins ───────────────────────────────────────────────────
// Storage is always emptied before the database rows are removed,
// so no media file is ever orphaned against the storage quota.
// SECURITY: O-4 — room-admin destructive actions refuse to operate on
// rooms flagged is_site_admin = true. Only the site-admin path
// (siteAdminDeleteRoom) can touch those. Tested in batch7-polaris.test.mjs.
export const adminDeleteRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(roomInput)
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    // O-4: refuse if this is a protected (site-admin) room.
    const { data: protected_ } = await context.supabase.rpc("is_protected_room", {
      p_room_id: data.roomId,
    });
    if (protected_ === true) throw new Error("This room cannot be deleted from here.");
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
    // O-4: refuse if this is a protected (site-admin) room.
    const { data: protected_ } = await context.supabase.rpc("is_protected_room", {
      p_room_id: data.roomId,
    });
    if (protected_ === true) throw new Error("This room's messages cannot be cleared from here.");
    const { clearMessagesFor } = await import("@/lib/admin.server");
    return clearMessagesFor(data.roomId);
  });

// Removes old encrypted media files left behind after a key rotation. The new
// files are already uploaded by the client; this cleans up the orphans using
// the service role because the client's storage DELETE policy only allows
// the uploader or room admin to delete (see H-2 fix in migration 20261227).
export const adminPurgeMediaPaths = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { roomId: string; paths: string[] }) =>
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

// ── H-4: Recovery codes ───────────────────────────────────────────

// SECURITY: H-4 — generates 10 one-time recovery codes, shown once.
// Returns the plaintext codes to the caller; they are never stored
// in plaintext. The caller (dashboard) must display them and ask the
// user to confirm by typing one back.
export const adminGenerateRecoveryCodes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(roomInput)
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    const { data: codes, error } = await context.supabase.rpc("generate_recovery_codes", {
      p_room_id: data.roomId,
    });
    if (error) throw friendlyError(error, "Could not generate recovery codes.");
    return { codes: (codes ?? []) as string[] };
  });

// SECURITY: H-4 — user types one code back to prove they saved them.
// Does not consume the code. Sets recovery_codes_confirmed = true.
export const adminConfirmRecoveryCodes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { roomId: string; code: string }) =>
    z.object({ roomId: z.string().min(1).max(200), code: z.string().min(1).max(20) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    const { data: ok, error } = await context.supabase.rpc("confirm_recovery_codes_saved", {
      p_room_id: data.roomId,
      p_code: data.code,
    });
    if (error) throw friendlyError(error, "Could not verify the code.");
    return { confirmed: ok === true };
  });

export const adminListRecoveryAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(roomInput)
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    const { data: alerts, error } = await context.supabase.rpc("list_recovery_alerts", {
      p_room_id: data.roomId,
    });
    if (error) throw friendlyError(error, "Could not load recovery alerts.");
    return { alerts: alerts ?? [] };
  });

export const adminCancelRecovery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { alertId: string }) => z.object({ alertId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: ok, error } = await context.supabase.rpc("cancel_recovery", {
      p_alert_id: data.alertId,
    });
    if (error) throw friendlyError(error, "Could not cancel the recovery.");
    return { cancelled: ok === true };
  });

// ── O-2: Admin sessions ───────────────────────────────────────────

export const adminStartSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(roomInput)
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");
    const { data: sessionId, error } = await context.supabase.rpc("start_admin_session", {
      p_room_id: data.roomId,
    });
    if (error) throw friendlyError(error, "Could not start admin session.");
    return { sessionId: sessionId as string | null };
  });

export const adminTouchSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { sessionId: string }) =>
    z.object({ sessionId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: status, error } = await context.supabase.rpc("touch_admin_session", {
      p_session_id: data.sessionId,
    });
    if (error) throw friendlyError(error, "Session check failed.");
    return { status: status as string };
  });

export const adminEndSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { sessionId: string }) =>
    z.object({ sessionId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: ok, error } = await context.supabase.rpc("end_admin_session", {
      p_session_id: data.sessionId,
    });
    if (error) throw friendlyError(error, "Could not end session.");
    return { ended: ok === true };
  });

// ── O-3: Step-up auth ─────────────────────────────────────────────
// SECURITY: O-3 — verifies a Key B (8-digit TOTP) code and records
// the step-up for the given tier. The caller must have an active
// admin session. Critical actions require a separate critical step-up.
export const adminVerifyStepUp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (data: { roomId: string; sessionId: string; code: string; tier: "sensitive" | "critical" }) =>
      z
        .object({
          roomId: z.string().min(1).max(200),
          sessionId: z.string().uuid(),
          code: z.string().min(1).max(20),
          tier: z.enum(["sensitive", "critical"]),
        })
        .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_room_admin", {
      p_room_id: data.roomId,
    });
    if (allowed !== true) throw new Error("Not authorized");

    // Verify the TOTP code against the room's totp_secret (Key B).
    // We need the secret — fetch it via the admin client.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: room } = await supabaseAdmin
      .from("rooms")
      .select("totp_secret")
      .eq("id", data.roomId)
      .single();
    if (!room?.totp_secret) throw new Error("This room has no password authenticator.");

    const { data: valid, error: verifyErr } = await context.supabase.rpc("verify_totp_code", {
      p_secret_hex: room.totp_secret,
      p_code: data.code,
    });
    if (verifyErr) throw friendlyError(verifyErr, "Could not verify the code.");
    if (valid !== true) throw new Error("That code is not valid. Try the current 8-digit code.");

    const { error: recordErr } = await context.supabase.rpc("record_step_up", {
      p_session_id: data.sessionId,
      p_tier: data.tier,
    });
    if (recordErr) throw friendlyError(recordErr, "Could not record step-up.");
    return { verified: true };
  });

export const adminCheckStepUp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { sessionId: string; tier: "sensitive" | "critical" }) =>
    z.object({ sessionId: z.string().uuid(), tier: z.enum(["sensitive", "critical"]) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: ok, error } = await context.supabase.rpc("check_step_up", {
      p_session_id: data.sessionId,
      p_tier: data.tier,
    });
    if (error) throw friendlyError(error, "Step-up check failed.");
    return { hasStepUp: ok === true };
  });

import { friendlyError } from "@/lib/errors";
import { supabase } from "@/integrations/supabase/client";
import type { RoomSummary } from "@/types";

export async function ensureAnonSession(): Promise<string | null> {
  // Wrap in a timeout so a slow/unreachable Supabase doesn't hang the
  // app forever on the green loading screen.
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000));

  const session = await Promise.race([
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user?.id) return data.session.user.id;

      // Supabase Auth has its own built-in rate limiting for anonymous
      // sign-ins (rate_limit_anonymous_users config). We rely on that
      // instead of a custom pre-check RPC, which was adding latency and
      // a failure point to every signup.
      const { data: signed, error } = await supabase.auth.signInAnonymously();
      if (error) throw friendlyError(error, "Something went wrong. Please try again.");
      return signed.user?.id ?? null;
    })(),
    timeout,
  ]);

  return session;
}

export async function createRoom(
  name: string,
  password: string,
  recoveryPhrase: string,
  encryptionEnabled: boolean,
): Promise<{ id: string; roomCode: string }> {
  const { data, error } = await supabase.rpc("create_room", {
    p_name: name,
    p_password: password,
    p_recovery_phrase: recoveryPhrase,
    p_encryption_enabled: encryptionEnabled,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  if (!data) throw new Error("The room could not be created.");
  return { id: data.id as string, roomCode: data.room_code as string };
}

export async function joinRoom(
  roomId: string,
  password: string,
  totpCode?: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("join_room", {
    p_room_id: roomId,
    p_password: password,
    p_totp_code: totpCode ?? null,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data as string | null;
}

export async function verifyRoomPassword(roomId: string, password: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("verify_room_password", {
    p_room_id: roomId,
    p_password: password,
  });
  if (error) return false;
  return Boolean(data);
}

export async function reclaimAdmin(
  roomId: string,
  recoveryPhrase: string,
  totpCode?: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("reclaim_admin", {
    p_room_id: roomId,
    p_recovery_phrase: recoveryPhrase,
    p_totp_code: totpCode ?? null,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  // G6: reclaim_admin returns:
  //   <room_id> — recovery complete (success)
  //   'PENDING' — recovery started, must wait 24h
  //   null     — wrong phrase, not found, or rate limited
  return data as string | null;
}

/** Check whether a room has TOTP (authenticator app) enabled. */
export async function roomHasTotp(roomId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("room_has_totp", {
    p_room_id: roomId,
  });
  if (error) return false;
  return Boolean(data);
}

/**
 * I4: Get the Key A / Key B security status for the POLARIS dashboard.
 * Calls admin_security_status, which only answers for the room's admin
 * with an active admin session. For anybody else it returns null.
 */
export async function adminSecurityStatus(
  roomId: string,
): Promise<{ hasPasswordTotp: boolean; hasIdentityTotp: boolean } | null> {
  const { data, error } = await supabase.rpc("admin_security_status", {
    p_room_id: roomId,
  });
  if (error || !data || data.length === 0) return null;
  const row = data[0];
  return {
    hasPasswordTotp: Boolean(row.has_password_totp),
    hasIdentityTotp: Boolean(row.has_identity_totp),
  };
}

/** Enable TOTP on a room (admin only). The code must verify before storing. */
export async function enableRoomTotp(
  roomId: string,
  secretHex: string,
  code: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("enable_room_totp", {
    p_room_id: roomId,
    p_secret_hex: secretHex,
    p_code: code,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data === true;
}

/** Disable TOTP on a room (admin only). Requires a current TOTP code. */
export async function disableRoomTotp(roomId: string, code: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("disable_room_totp", {
    p_room_id: roomId,
    p_code: code,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data === true;
}

// ── Dynamic Room Identity (8-digit TOTP) ────────────────────────────
// A second, independent TOTP mechanism. The room ID itself includes a
// rotating 8-digit suffix: "polaris-XXXXXXXX". The admin enrolls a
// separate secret in their authenticator app and enters the current code
// as part of the room ID at login.

/** Check whether a room has dynamic identity TOTP enabled. */
export async function roomHasIdentityTotp(roomId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("room_has_identity_totp", {
    p_room_id: roomId,
  });
  if (error) return false;
  return Boolean(data);
}

/** Enable dynamic identity TOTP on a room (admin only). The code must verify. */
export async function enableIdentityTotp(
  roomId: string,
  secretHex: string,
  code: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("enable_identity_totp", {
    p_room_id: roomId,
    p_secret_hex: secretHex,
    p_code: code,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data === true;
}

/** Disable / reset dynamic identity TOTP (admin only). Requires a current code. */
export async function disableIdentityTotp(roomId: string, code: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("disable_identity_totp", {
    p_room_id: roomId,
    p_code: code,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data === true;
}

export async function listMyRooms(): Promise<RoomSummary[]> {
  const { data: session } = await supabase.auth.getSession();
  const myId = session.session?.user?.id ?? null;
  if (!myId) return [];

  const { data, error } = await supabase
    .from("room_members")
    .select(
      "room_id, joined_at, last_read_at, rooms(id, name, room_code, admin_user_id, is_site_admin)",
    )
    .eq("user_id", myId)
    .order("joined_at", { ascending: true });

  if (error) throw friendlyError(error, "Something went wrong. Please try again.");

  const rows = (data ?? [])
    .map((row) => {
      const room = row.rooms as {
        id: string;
        name: string | null;
        room_code: string | null;
        admin_user_id: string | null;
        is_site_admin: boolean;
      } | null;
      if (!room || room.is_site_admin) return null;
      return {
        id: room.id,
        name: room.name ?? room.id,
        ...(room.room_code ? { room_code: room.room_code } : {}),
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
    .select("id, name, room_code, admin_user_id, encryption_enabled, was_ever_encrypted")
    .eq("id", roomId)
    .maybeSingle();

  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  if (!data?.id) return null;
  return {
    id: data.id,
    name: data.name ?? data.id,
    room_code: data.room_code ?? undefined,
    admin_user_id: data.admin_user_id,
    encryption_enabled: data.encryption_enabled !== false,
    was_ever_encrypted: data.was_ever_encrypted === true,
  };
}

/**
 * True when the signed-in session is still a member of the room. Used before
 * reopening a remembered room, because anonymous sessions can be replaced and
 * stored room IDs can outlive the membership they came from.
 */
export async function isRoomMember(roomId: string): Promise<boolean> {
  const { data: session } = await supabase.auth.getSession();
  const myId = session.session?.user?.id ?? null;
  if (!myId) return false;

  const { data, error } = await supabase
    .from("room_members")
    .select("room_id")
    .eq("room_id", roomId)
    .eq("user_id", myId)
    .maybeSingle();

  if (error) return false;
  return data?.room_id === roomId;
}

export async function markRoomRead(roomId: string, userId?: string | null): Promise<void> {
  // P-1/P-10: Accept userId as a param to avoid calling getSession() on every tick.
  let myId = userId ?? undefined;
  if (!myId) {
    const { data: session } = await supabase.auth.getSession();
    myId = session.session?.user?.id;
  }
  if (!myId) return;
  await supabase
    .from("room_members")
    .update({ last_read_at: new Date().toISOString() })
    .eq("room_id", roomId)
    .eq("user_id", myId);
}

export async function fetchOtherMembersLastRead(
  roomId: string,
  userId?: string | null,
): Promise<string | null> {
  let myId = userId ?? undefined;
  if (!myId) {
    const { data: session } = await supabase.auth.getSession();
    myId = session.session?.user?.id ?? undefined;
  }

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

// Room deletion and message clearing run server-side (see
// src/lib/roomAdmin.functions.ts) so storage is always emptied before the
// database rows, regardless of the caller's storage policies.

/**
 * True when the room is flagged as a site administration room (POLARIS).
 * Used by the router to render the PolarisDashboard instead of ChatRoom.
 */
export async function isSiteAdminRoom(roomId: string): Promise<boolean> {
  const { data } = await supabase
    .from("rooms_public")
    .select("is_site_admin")
    .eq("id", roomId)
    .maybeSingle();
  return data?.is_site_admin === true;
}

export async function changeRoomPassword(roomId: string, newPassword: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("change_room_password", {
    p_room_id: roomId,
    p_new_password: newPassword,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data === true;
}

/** Set or update the room's recovery phrase (admin only).
 * G2: calls the guarded set_recovery_phrase (requires session + critical
 * step-up when flags are ON), not the old unguarded set_room_recovery_phrase. */
export async function setRoomRecoveryPhrase(
  roomId: string,
  recoveryPhrase: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("set_recovery_phrase", {
    p_room_id: roomId,
    p_recovery_phrase: recoveryPhrase,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data === true;
}

/** Encryption state of a room the caller has just joined. */
export async function getRoomEncryption(
  roomId: string,
): Promise<{ enabled: boolean; wasEverEncrypted: boolean } | null> {
  const { data } = await supabase
    .from("rooms_public")
    .select("encryption_enabled, was_ever_encrypted")
    .eq("id", roomId)
    .maybeSingle();
  if (!data) return null;
  return {
    enabled: data.encryption_enabled !== false,
    wasEverEncrypted: data.was_ever_encrypted === true,
  };
}

export interface RoomMember {
  user_id: string;
  joined_at: string;
}

/**
 * Every member of a room the caller belongs to. RLS
 * (`room_members_select_same_room`) already restricts this to rooms the caller
 * is in, so an admin sees the full roster for their own room.
 */
export async function listRoomMembers(roomId: string): Promise<RoomMember[]> {
  const { data, error } = await supabase
    .from("room_members")
    .select("user_id, joined_at")
    .eq("room_id", roomId)
    .order("joined_at", { ascending: true });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return (data ?? []) as RoomMember[];
}

/**
 * Removes a member from a room. Server-side (`kick_room_member`) so the DELETE
 * succeeds despite there being no client DELETE grant on `room_members`; the
 * function re-checks admin ownership and refuses self-kicks.
 */
export async function kickMember(roomId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("kick_room_member", {
    p_room_id: roomId,
    p_user_id: userId,
  });
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data === true;
}

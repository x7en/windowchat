import { friendlyError } from "@/lib/errors";
import { supabase } from "@/integrations/supabase/client";
import { createMediaUrl } from "@/lib/chat";
import { formatPresence, THEME_COLORS, STATUS_PRESETS } from "@/lib/profileHelpers";

export { formatPresence, THEME_COLORS, STATUS_PRESETS };

export interface Profile {
  user_id: string;
  display_name: string | null;
  bio: string | null;
  avatar_path: string | null;
  user_tag: string | null;
  status: string | null;
  status_set_at: string | null;
  last_seen_at: string | null;
  hide_presence: boolean | null;
  theme_color: string | null;
  prevent_deletion: boolean | null;
}

const PROFILE_COLUMNS =
  "user_id, display_name, bio, avatar_path, user_tag, status, status_set_at, last_seen_at, hide_presence, theme_color, prevent_deletion";

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return (data as Profile | null) ?? null;
}

export async function getProfiles(userIds: string[]): Promise<Record<string, Profile>> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  if (unique.length === 0) return {};
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .in("user_id", unique);
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  const map: Record<string, Profile> = {};
  for (const row of (data ?? []) as Profile[]) map[row.user_id] = row;
  return map;
}

// Avatars are stored unencrypted under avatars/{user_id}/ because a profile is
// shared across rooms that each have their own key.
export async function uploadAvatar(userId: string, file: File): Promise<string> {
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(file.name);
  const ext = extMatch ? extMatch[1].toLowerCase() : "jpg";
  const path = `avatars/${userId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage
    .from("chat-media")
    .upload(path, file, { contentType: file.type || "image/jpeg", upsert: false });
  if (error) throw new Error(`Avatar upload failed: ${error.message}`);
  return path;
}

export async function avatarUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    return await createMediaUrl(path);
  } catch {
    return null;
  }
}

export async function saveProfile(input: {
  userId: string;
  displayName: string;
  bio: string | null;
  avatarPath?: string | null;
  status?: string | null;
  hidePresence?: boolean;
  themeColor?: string | null;
  preventDeletion?: boolean;
}): Promise<Profile> {
  const existing = await getProfile(input.userId);
  const patch: {
    display_name: string;
    bio: string | null;
    avatar_path?: string | null;
    status?: string | null;
    hide_presence?: boolean | null;
    theme_color?: string | null;
    prevent_deletion?: boolean;
  } = {
    display_name: input.displayName,
    bio: input.bio,
  };
  if (input.avatarPath !== undefined && input.avatarPath !== null) {
    patch.avatar_path = input.avatarPath;
  }
  if (input.status !== undefined) {
    patch.status = input.status || null;
  }
  if (input.hidePresence !== undefined) {
    patch.hide_presence = input.hidePresence;
  }
  if (input.themeColor !== undefined) {
    patch.theme_color = input.themeColor || null;
  }
  if (input.preventDeletion !== undefined) {
    patch.prevent_deletion = input.preventDeletion;
  }

  if (existing) {
    const { data, error } = await supabase
      .from("profiles")
      .update(patch)
      .eq("user_id", input.userId)
      .select(PROFILE_COLUMNS)
      .single();
    if (error) throw friendlyError(error, "Something went wrong. Please try again.");
    return data as Profile;
  }

  const { data, error } = await supabase
    .from("profiles")
    .insert({ user_id: input.userId, ...patch })
    .select(PROFILE_COLUMNS)
    .single();
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return data as Profile;
}

/** Pings the server to update the user's last-seen timestamp. */
export async function updatePresence(): Promise<void> {
  const { error } = await supabase.rpc("update_presence");
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
}

import { supabase } from "@/integrations/supabase/client";
import { createMediaUrl } from "@/lib/chat";

export interface Profile {
  user_id: string;
  display_name: string | null;
  bio: string | null;
  avatar_path: string | null;
  user_tag: string | null;
}

const PROFILE_COLUMNS = "user_id, display_name, bio, avatar_path, user_tag";

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Profile | null) ?? null;
}

export async function getProfiles(userIds: string[]): Promise<Record<string, Profile>> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  if (unique.length === 0) return {};
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .in("user_id", unique);
  if (error) throw new Error(error.message);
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
}): Promise<Profile> {
  const existing = await getProfile(input.userId);
  const patch: {
    display_name: string;
    bio: string | null;
    updated_at: string;
    avatar_path?: string;
  } = {
    display_name: input.displayName,
    bio: input.bio,
    updated_at: new Date().toISOString(),
  };
  if (input.avatarPath !== undefined && input.avatarPath !== null) {
    patch.avatar_path = input.avatarPath;
  }

  if (existing) {
    const { data, error } = await supabase
      .from("profiles")
      .update(patch)
      .eq("user_id", input.userId)
      .select(PROFILE_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return data as Profile;
  }

  const { data, error } = await supabase
    .from("profiles")
    .insert({ user_id: input.userId, ...patch })
    .select(PROFILE_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as Profile;
}

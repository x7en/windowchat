export async function verifyRoomPassword(roomId: string, password: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { data, error } = await supabaseAdmin
    .from("rooms")
    .select("id, password_hash")
    .eq("id", roomId)
    .maybeSingle();

  if (error) {
    return { ok: false as const, error: "Could not reach the server. Try again." };
  }

  if (!data) {
    return { ok: false as const, error: "Room not found." };
  }

  if (data.password_hash !== password) {
    return { ok: false as const, error: "The password is incorrect. Try again." };
  }

  return { ok: true as const, roomId: data.id };
}

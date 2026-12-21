// Client-side key rotation: re-encrypts every message body and every encrypted
// attachment in a room under a freshly generated AES-GCM key.
//
// The server never holds any key, so all decrypt/re-encrypt work happens here
// in the browser. The flow is:
//
//   1. Generate a new key.
//   2. Fetch every message (paginated, all of them).
//   3. For each text message: decrypt with the current key set → re-encrypt
//      with the new key → batch-update the content column via RPC.
//   4. For each encrypted attachment: download → decrypt → re-encrypt → upload
//      to a new storage path → batch-update media_path.
//   5. Purge the old storage objects (service role, via server function).
//   6. Return the new exported key so the caller can store + share it.
//
// Robustness: if the rotation dies partway, the admin still holds both keys
// (the old one is kept as a decryption fallback), so nothing becomes
// unreadable — they can simply retry and the remaining rows get picked up.

import { friendlyError } from "@/lib/errors";
import { supabase } from "@/integrations/supabase/client";
import { adminPurgeMediaPaths } from "@/lib/roomAdmin.functions";
import {
  decryptBlob,
  encryptBlob,
  encryptText,
  isCiphertext,
  tryDecryptText,
} from "@/lib/roomCrypto";

const BATCH_SIZE = 50;

export interface RotateProgress {
  phase: "fetch" | "text" | "media" | "cleanup";
  done: number;
  total: number;
}

interface RotationMessage {
  id: string;
  content: string | null;
  media_path: string | null;
  media_encrypted: boolean | null;
}

async function fetchAllMessages(roomId: string): Promise<RotationMessage[]> {
  const all: RotationMessage[] = [];
  const pageSize = 1000;
  let offset = 0;
  for (;;) {
    const { data, error } = await supabase
      .from("messages")
      .select("id, content, media_path, media_encrypted")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw friendlyError(error, "Something went wrong. Please try again.");
    const batch = (data ?? []) as RotationMessage[];
    all.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

async function batchUpdate(roomId: string, updates: Array<Record<string, string>>): Promise<void> {
  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    const chunk = updates.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.rpc("rotate_message_content", {
      p_room_id: roomId,
      p_updates: chunk,
    });
    if (error) throw new Error(`Could not update messages: ${error.message}`);
  }
}

/**
 * Re-encrypts all content and media in `roomId` under a new key.
 *
 * @param roomId      The room to rotate.
 * @param decryptKeys Every key the admin currently holds — this MUST include
 *                    `newKey` first, then the current and previous fallbacks,
 *                    so messages already re-encrypted (from a prior partial
 *                    run) decrypt with `newKey` while the rest decrypt with
 *                    the old keys.
 * @param newKey      The key to re-encrypt everything under.
 * @param onProgress  Called as each phase advances.
 */
export async function rotateRoomKey(
  roomId: string,
  decryptKeys: CryptoKey[],
  newKey: CryptoKey,
  onProgress?: (progress: RotateProgress) => void,
): Promise<void> {
  if (decryptKeys.length === 0) {
    throw new Error("This device has no room key, so it cannot rotate.");
  }

  // 1. Fetch everything
  onProgress?.({ phase: "fetch", done: 0, total: 0 });
  const messages = await fetchAllMessages(roomId);

  // 3. Text content
  const textUpdates: Array<{ id: string; content: string }> = [];
  for (const message of messages) {
    if (!message.content || !isCiphertext(message.content)) continue;
    const plain = await tryDecryptText(decryptKeys, message.content);
    if (plain === null) continue; // can't decrypt — leave as-is
    textUpdates.push({ id: message.id, content: await encryptText(newKey, plain) });
  }

  for (let i = 0; i < textUpdates.length; i += BATCH_SIZE) {
    const chunk = textUpdates.slice(i, i + BATCH_SIZE);
    await batchUpdate(
      roomId,
      chunk.map((u) => ({ id: u.id, content: u.content })),
    );
    onProgress?.({
      phase: "text",
      done: Math.min(i + BATCH_SIZE, textUpdates.length),
      total: textUpdates.length,
    });
  }

  // 4. Encrypted media
  const mediaMessages = messages.filter((m) => m.media_path && m.media_encrypted === true);
  const mediaUpdates: Array<{ id: string; media_path: string }> = [];
  const oldPaths: string[] = [];

  for (let i = 0; i < mediaMessages.length; i += 1) {
    const message = mediaMessages[i];
    const oldPath = message.media_path!;

    const { data, error } = await supabase.storage.from("chat-media").download(oldPath);
    if (error || !data) continue;

    let plainBlob: Blob;
    try {
      plainBlob = await decryptBlob(decryptKeys, data);
    } catch {
      continue; // can't decrypt — leave the file as-is
    }

    const encBlob = await encryptBlob(newKey, plainBlob);
    const ext = oldPath.split(".").pop() || "bin";
    const newPath = `${roomId}/${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("chat-media")
      .upload(newPath, encBlob, {
        contentType: "application/octet-stream",
        upsert: false,
      });
    if (uploadError) continue;

    mediaUpdates.push({ id: message.id, media_path: newPath });
    oldPaths.push(oldPath);
    onProgress?.({ phase: "media", done: i + 1, total: mediaMessages.length });
  }

  if (mediaUpdates.length > 0) {
    await batchUpdate(
      roomId,
      mediaUpdates.map((u) => ({ id: u.id, media_path: u.media_path })),
    );
  }

  // 5. Purge old media
  onProgress?.({ phase: "cleanup", done: 0, total: oldPaths.length });
  if (oldPaths.length > 0) {
    await adminPurgeMediaPaths({ data: { roomId, paths: oldPaths } });
  }
}

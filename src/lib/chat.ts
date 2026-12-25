import { friendlyError } from "@/lib/errors";
import { supabase } from "@/integrations/supabase/client";
import { assertSendable } from "@/lib/sendGuard";
import { decryptBlob, encryptBlob, encryptText } from "@/lib/roomCrypto";
import { signMessage } from "@/lib/userKeys";
import type { ChatMessage, MediaType } from "@/types";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SIGNED_URL_TTL = 300;

export function formatFileSize(bytes: number | null): string {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const MESSAGE_PAGE_SIZE = 100;

// Real room total, independent of what's currently paginated into state.
// P-5: Fetch only messages newer than a given timestamp (for incremental
// reload on tab focus, instead of replacing the whole list).
export async function fetchMessagesAfter(roomId: string, after: string): Promise<ChatMessage[]> {
  // G12: select only the columns we need instead of "*" to reduce payload.
  const { data, error } = await supabase
    .from("messages")
    .select(
      "id,room_id,sender_name,sender_user_id,content,media_path,media_type,media_encrypted,duration_seconds,file_name,file_size,created_at,is_announcement,announcement_data,sender_signature",
    )
    .eq("room_id", roomId)
    .gt("created_at", after)
    .order("created_at", { ascending: true })
    .limit(MESSAGE_PAGE_SIZE);
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return (data ?? []) as ChatMessage[];
}

// P-5: Estimated count (faster than exact on large tables).
export async function countMessagesEstimated(roomId: string): Promise<number> {
  const { count, error } = await supabase
    .from("messages")
    .select("*", { count: "estimated", head: true })
    .eq("room_id", roomId);
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return count ?? 0;
}

export async function countMessages(roomId: string): Promise<number> {
  const { count, error } = await supabase
    .from("messages")
    .select("*", { count: "exact", head: true })
    .eq("room_id", roomId);
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return count ?? 0;
}

// Newest page first; pass `before` (an ISO created_at) to walk backwards.
export async function fetchMessages(roomId: string, before?: string): Promise<ChatMessage[]> {
  // G12: select only the columns we need instead of "*" to reduce payload.
  let query = supabase
    .from("messages")
    .select(
      "id,room_id,sender_name,sender_user_id,content,media_path,media_type,media_encrypted,duration_seconds,file_name,file_size,created_at,is_announcement,announcement_data,sender_signature",
    )
    .eq("room_id", roomId)
    .order("created_at", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  if (before) query = query.lt("created_at", before);

  const { data, error } = await query;
  if (error) throw friendlyError(error, "Something went wrong. Please try again.");
  return ((data ?? []) as unknown as ChatMessage[]).reverse();
}

// Uploads the file encrypted with the room key and returns the bare storage
// path. Signed URLs are minted on demand at display time, never persisted.
export async function uploadChatMedia(
  roomId: string,
  blob: Blob,
  fileName: string,
  key: CryptoKey | null,
): Promise<{ path: string; encrypted: boolean }> {
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(fileName);
  const ext = extMatch ? extMatch[1].toLowerCase() : "bin";
  const path = `${roomId}/${crypto.randomUUID()}.${ext}`;

  let payload: Blob;
  try {
    payload = key ? await encryptBlob(key, blob) : blob;
  } catch {
    throw new Error("The attachment could not be encrypted on this device.");
  }

  // Encrypted bytes are not the original media any more, so upload them under
  // a generic content type rather than inheriting the recording's type.
  const { error: uploadError } = await supabase.storage.from("chat-media").upload(path, payload, {
    contentType: key ? "application/octet-stream" : blob.type || "application/octet-stream",
    upsert: false,
    cacheControl: "3600",
  });

  if (uploadError) {
    // Clean up any partial upload so orphaned bytes don't accumulate.
    try {
      await supabase.storage.from("chat-media").remove([path]);
    } catch {
      // Best-effort — the upload error is the primary concern.
    }
    throw friendlyError(uploadError, "Upload failed. Please try again.");
  }
  return { path, encrypted: Boolean(key) };
}

/**
 * Removes a storage object. Used when a message send fails after a successful
 * upload, so the orphaned attachment doesn't linger in storage forever.
 */
export async function removeChatMedia(path: string): Promise<void> {
  try {
    await supabase.storage.from("chat-media").remove([path]);
  } catch {
    // Best-effort cleanup.
  }
}

export async function createMediaUrl(path: string): Promise<string> {
  // M-3: Reject any path that looks like a URL — media_path must be a
  // storage object path (e.g. "room-uuid/filename"), never an outside link.
  if (/^https?:\/\//.test(path) || path.includes("://")) {
    throw new Error("Invalid media path.");
  }
  const { data, error } = await supabase.storage
    .from("chat-media")
    .createSignedUrl(path, SIGNED_URL_TTL);
  if (error || !data?.signedUrl) throw friendlyError(error, "Could not link the file.");
  return data.signedUrl;
}

// Downloads and decrypts an attachment into a local object URL.
// Legacy plaintext uploads fall back to a short-lived signed URL.
// Accepts a single key or an array (current + previous fallbacks) so media
// stays viewable during and after a key rotation.
export async function resolveMediaUrl(
  path: string,
  keys: CryptoKey | CryptoKey[] | null,
  mimeType?: string,
  encrypted?: boolean | null,
): Promise<{ url: string; revoke: boolean }> {
  const keyList = !keys ? [] : Array.isArray(keys) ? keys : [keys];
  // M-3: Reject URL-like paths — they can only be storage object paths.
  if (path.includes("://")) {
    throw new Error("Invalid media path.");
  }
  if (keyList.length === 0 || encrypted === false) {
    return { url: await createMediaUrl(path), revoke: false };
  }

  const { data, error } = await supabase.storage.from("chat-media").download(path);
  if (error || !data) return { url: await createMediaUrl(path), revoke: false };

  try {
    const plain = await decryptBlob(keyList, data, mimeType);
    return { url: URL.createObjectURL(plain), revoke: true };
  } catch {
    return { url: await createMediaUrl(path), revoke: false };
  }
}

export async function sendMessage(input: {
  roomId: string;
  senderName: string;
  content?: string | null;
  mediaPath?: string | null;
  mediaType?: MediaType;
  fileName?: string | null;
  fileSize?: number | null;
  mediaEncrypted?: boolean | null;
  durationSeconds?: number | null;
  senderUserId?: string | null;
  key: CryptoKey | null;
  /**
   * Whether the room is encrypted. Defaults to true so a caller that forgets
   * to pass a key fails instead of writing plaintext into an encrypted room.
   */
  encrypted?: boolean;
  /**
   * M-7: ECDSA signing key for message integrity. When provided, the message
   * content (ciphertext) is signed so recipients can verify the sender.
   */
  signingKey?: CryptoKey | null;
}): Promise<ChatMessage | null> {
  assertSendable({
    encrypted: input.encrypted,
    hasKey: Boolean(input.key),
    content: input.content,
    mediaPath: input.mediaPath,
  });

  const plain = input.content ?? null;
  const content = plain && input.key ? await encryptText(input.key, plain) : plain;

  // M-7: Sign the stored content (ciphertext for encrypted rooms, plaintext
  // otherwise) so recipients can verify the message originated from this sender.
  let senderSignature: string | null = null;
  if (content && input.signingKey) {
    try {
      senderSignature = await signMessage(input.signingKey, content);
    } catch {
      // Signing failure is non-fatal — message still sends, just unsigned.
    }
  }

  // Build the insert row. sender_signature is only included when present
  // so the insert works even if the column doesn't exist yet (batch 9
  // not applied) or the column-level grant is missing.
  const row = {
    room_id: input.roomId,
    sender_name: input.senderName,
    sender_user_id: input.senderUserId ?? null,
    content,
    media_path: input.mediaPath ?? null,
    media_type: input.mediaType ?? "text",
    media_encrypted: input.mediaEncrypted ?? null,
    duration_seconds: input.durationSeconds ?? null,
    file_name: input.fileName ?? null,
    file_size: input.fileSize ?? null,
    ...(senderSignature ? { sender_signature: senderSignature } : {}),
  };

  const { data, error } = await supabase.from("messages").insert(row).select("*").single();

  if (error) throw friendlyError(error, "Could not send the message. Please try again.");
  return (data as ChatMessage) ?? null;
}

const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

export function splitLinks(text: string): Array<{ text: string; href?: string }> {
  const parts: Array<{ text: string; href?: string }> = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) parts.push({ text: text.slice(lastIndex, index) });
    parts.push({ text: match[0], href: match[0] });
    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) parts.push({ text: text.slice(lastIndex) });
  return parts;
}

// MSN emoticons are stored as :msnN: tokens in message text. This splits a
// plain-text string into runs of text and emoticon markers so the renderer can
// swap in <img> tags. Call this on the non-link portions from splitLinks.
const MSN_PATTERN = /:msn(\d+):/g;

export function splitEmoticons(text: string): Array<{ text: string; msnId?: number }> {
  const parts: Array<{ text: string; msnId?: number }> = [];
  let lastIndex = 0;

  for (const match of text.matchAll(MSN_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) parts.push({ text: text.slice(lastIndex, index) });
    parts.push({ text: match[0], msnId: parseInt(match[1], 10) });
    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) parts.push({ text: text.slice(lastIndex) });
  return parts;
}

// Builds the token that represents an MSN emoticon in message text.
export function msnToken(id: number): string {
  return `:msn${id}:`;
}

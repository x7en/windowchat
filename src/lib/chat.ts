import { supabase } from "@/integrations/supabase/client";
import type { ChatMessage, MediaType } from "@/types";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SIGNED_URL_TTL = 60 * 60 * 24 * 365;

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

export function mediaTypeForFile(file: File): MediaType {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  return "document";
}

export async function fetchMessages(roomId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("room_id", roomId)
    .order("created_at", { ascending: true })
    .limit(500);

  if (error) throw new Error(error.message);
  return (data ?? []) as ChatMessage[];
}

export async function uploadChatMedia(
  roomId: string,
  blob: Blob,
  fileName: string,
): Promise<string> {
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(fileName);
  const ext = extMatch ? extMatch[1].toLowerCase() : "bin";
  const path = `${roomId}/${crypto.randomUUID()}.${ext}`;


  const { error: uploadError } = await supabase.storage
    .from("chat-media")
    .upload(path, blob, { contentType: blob.type || "application/octet-stream", upsert: false });

  if (uploadError) throw new Error(uploadError.message);

  const { data, error } = await supabase.storage
    .from("chat-media")
    .createSignedUrl(path, SIGNED_URL_TTL);

  if (error || !data?.signedUrl) throw new Error(error?.message ?? "Could not link the file.");
  return data.signedUrl;
}

export async function sendMessage(input: {
  roomId: string;
  senderName: string;
  content?: string | null;
  mediaUrl?: string | null;
  mediaType?: MediaType;
  fileName?: string | null;
  fileSize?: number | null;
}): Promise<void> {
  const { error } = await supabase.from("messages").insert({
    room_id: input.roomId,
    sender_name: input.senderName,
    content: input.content ?? null,
    media_url: input.mediaUrl ?? null,
    media_type: input.mediaType ?? "text",
    file_name: input.fileName ?? null,
    file_size: input.fileSize ?? null,
  });

  if (error) throw new Error(error.message);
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

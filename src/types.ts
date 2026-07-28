export type MediaType = "text" | "image" | "video" | "document";

export interface ChatMessage {
  id: string;
  room_id: string;
  sender_name: string;
  content: string | null;
  media_url: string | null;
  media_type: MediaType;
  file_name: string | null;
  file_size: number | null;
  created_at: string;
}

export interface ChatSession {
  roomId: string;
}

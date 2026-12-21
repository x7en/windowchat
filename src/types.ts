export type MediaType = "text" | "image" | "video" | "document" | "audio";

export interface ChatMessage {
  id: string;
  room_id: string;
  sender_name: string;
  sender_user_id: string | null;
  content: string | null;
  media_path: string | null;
  media_type: MediaType;
  media_encrypted: boolean | null;
  duration_seconds?: number | null;
  file_name: string | null;
  file_size: number | null;
  created_at: string;
  is_announcement?: boolean;
  announcement_data?: AnnouncementData | null;
  /** M-7: ECDSA signature over the ciphertext (or plaintext for non-encrypted rooms). */
  sender_signature?: string | null;
}

export interface AnnouncementData {
  type?: string;
  key_version?: string;
  heading?: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  room_code?: string;
  admin_user_id: string | null;
  encryption_enabled?: boolean;
  was_ever_encrypted?: boolean;
  last_read_at?: string;
  unread?: number;
}

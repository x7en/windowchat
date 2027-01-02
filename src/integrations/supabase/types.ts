export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      auth_attempts: {
        Row: {
          attempted_at: string
          id: string
          room_id: string
        }
        Insert: {
          attempted_at?: string
          id?: string
          room_id: string
        }
        Update: {
          attempted_at?: string
          id?: string
          room_id?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          content: string | null
          created_at: string
          duration_seconds: number | null
          file_name: string | null
          file_size: number | null
          id: string
          media_encrypted: boolean | null
          media_path: string | null
          media_type: string
          room_id: string
          sender_name: string
          sender_user_id: string | null
          is_announcement: boolean
          announcement_data: unknown | null
          sender_signature: string | null
        }
        Insert: {
          content?: string | null
          created_at?: string
          duration_seconds?: number | null
          file_name?: string | null
          file_size?: number | null
          id?: string
          media_encrypted?: boolean | null
          media_path?: string | null
          media_type?: string
          room_id: string
          sender_name: string
          sender_user_id?: string | null
          is_announcement?: boolean
          announcement_data?: unknown | null
          sender_signature?: string | null
        }
        Update: {
          content?: string | null
          created_at?: string
          duration_seconds?: number | null
          file_name?: string | null
          file_size?: number | null
          id?: string
          media_encrypted?: boolean | null
          media_path?: string | null
          media_type?: string
          room_id?: string
          sender_name?: string
          sender_user_id?: string | null
          is_announcement?: boolean
          announcement_data?: unknown | null
          sender_signature?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms_public"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_path: string | null
          bio: string | null
          display_name: string | null
          updated_at: string
          user_id: string
          user_tag: string | null
          status: string | null
          status_set_at: string | null
          last_seen_at: string | null
          hide_presence: boolean | null
          theme_color: string | null
          prevent_deletion: boolean | null
        }
        Insert: {
          avatar_path?: string | null
          bio?: string | null
          display_name?: string | null
          updated_at?: string
          user_id: string
          user_tag?: string | null
          status?: string | null
          status_set_at?: string | null
          last_seen_at?: string | null
          hide_presence?: boolean | null
          theme_color?: string | null
          prevent_deletion?: boolean | null
        }
        Update: {
          avatar_path?: string | null
          bio?: string | null
          display_name?: string | null
          updated_at?: string
          user_id?: string
          user_tag?: string | null
          status?: string | null
          status_set_at?: string | null
          last_seen_at?: string | null
          hide_presence?: boolean | null
          theme_color?: string | null
          prevent_deletion?: boolean | null
        }
        Relationships: []
      }
      room_members: {
        Row: {
          id: string
          joined_at: string
          last_read_at: string
          room_id: string
          user_id: string
        }
        Insert: {
          id?: string
          joined_at?: string
          last_read_at?: string
          room_id: string
          user_id: string
        }
        Update: {
          id?: string
          joined_at?: string
          last_read_at?: string
          room_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_members_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_members_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms_public"
            referencedColumns: ["id"]
          },
        ]
      }
      key_packages: {
        Row: {
          id: string
          room_id: string
          announcement_id: string | null
          recipient_user_id: string
          admin_user_id: string
          ephemeral_public_key: string
          encrypted_key: string
          key_version: string
          created_at: string
          imported_at: string | null
          distribution_signature: string | null
        }
        Insert: {
          id?: string
          room_id: string
          announcement_id?: string | null
          recipient_user_id: string
          admin_user_id: string
          ephemeral_public_key: string
          encrypted_key: string
          key_version: string
          created_at?: string
          imported_at?: string | null
          distribution_signature?: string | null
        }
        Update: {
          id?: string
          room_id?: string
          announcement_id?: string | null
          recipient_user_id?: string
          admin_user_id?: string
          ephemeral_public_key?: string
          encrypted_key?: string
          key_version?: string
          created_at?: string
          imported_at?: string | null
        }
        Relationships: []
      }
      room_bans: {
        Row: {
          room_id: string
          user_id: string
          banned_at: string
        }
        Insert: {
          room_id: string
          user_id: string
          banned_at?: string
        }
        Update: {
          room_id?: string
          user_id?: string
          banned_at?: string
        }
        Relationships: []
      }
      rooms: {
        Row: {
          admin_recovery_hash: string | null
          admin_user_id: string | null
          created_at: string
          created_by: string | null
          encryption_enabled: boolean
          id: string
          identity_totp_secret: string | null
          is_site_admin: boolean
          name: string | null
          password_hash: string | null
          room_code: string
          totp_secret: string | null
          was_ever_encrypted: boolean
        }
        Insert: {
          admin_recovery_hash?: string | null
          admin_user_id?: string | null
          created_at?: string
          created_by?: string | null
          encryption_enabled?: boolean
          id: string
          identity_totp_secret?: string | null
          is_site_admin?: boolean
          name?: string | null
          password_hash?: string | null
          room_code?: string
          totp_secret?: string | null
          was_ever_encrypted?: boolean
        }
        Update: {
          admin_recovery_hash?: string | null
          admin_user_id?: string | null
          created_at?: string
          created_by?: string | null
          encryption_enabled?: boolean
          id?: string
          identity_totp_secret?: string | null
          is_site_admin?: boolean
          name?: string | null
          password_hash?: string | null
          room_code?: string
          totp_secret?: string | null
          was_ever_encrypted?: boolean
        }
        Relationships: []
      }
      user_public_keys: {
        Row: {
          user_id: string
          public_key: string
          signing_public_key: string | null
          created_at: string
        }
        Insert: {
          user_id: string
          public_key: string
          signing_public_key?: string | null
          created_at?: string
        }
        Update: {
          user_id?: string
          public_key?: string
          signing_public_key?: string | null
          created_at?: string
        }
        Relationships: []
      }
      room_ip_bans: {
        Row: {
          room_id: string
          ip_hash: string
          banned_at: string
          expires_at: string
        }
        Insert: {
          room_id: string
          ip_hash: string
          banned_at?: string
          expires_at?: string
        }
        Update: {
          room_id?: string
          ip_hash?: string
          banned_at?: string
          expires_at?: string
        }
        Relationships: []
      }
      ip_rate_limits: {
        Row: {
          id: string
          ip_hash: string
          action: string
          attempted_at: string
        }
        Insert: {
          id?: string
          ip_hash: string
          action: string
          attempted_at?: string
        }
        Update: {
          id?: string
          ip_hash?: string
          action?: string
          attempted_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      rooms_public: {
        Row: {
          admin_user_id: string | null
          created_at: string | null
          created_by: string | null
          encryption_enabled: boolean | null
          id: string | null
          is_site_admin: boolean | null
          name: string | null
          room_code: string | null
          was_ever_encrypted: boolean | null
        }
        Insert: {
          admin_user_id?: string | null
          created_at?: string | null
          created_by?: string | null
          encryption_enabled?: boolean | null
          id?: string | null
          is_site_admin?: boolean | null
          name?: string | null
          room_code?: string | null
          was_ever_encrypted?: boolean | null
        }
        Update: {
          admin_user_id?: string | null
          created_at?: string | null
          created_by?: string | null
          encryption_enabled?: boolean | null
          id?: string | null
          is_site_admin?: boolean | null
          name?: string | null
          room_code?: string | null
          was_ever_encrypted?: boolean | null
        }
        Relationships: []
      }
    }
    Functions: {
      change_room_password: {
        Args: { p_new_password: string; p_room_id: string }
        Returns: boolean
      }
      verify_totp_code: {
        Args: { p_secret_hex: string; p_code: string }
        Returns: boolean
      }
      room_has_totp: {
        Args: { p_room_id: string }
        Returns: boolean
      }
      admin_security_status: {
        Args: { p_room_id: string }
        Returns: {
          has_password_totp: boolean
          has_identity_totp: boolean
        }[]
      }
      enable_room_totp: {
        Args: { p_room_id: string; p_secret_hex: string; p_code: string }
        Returns: boolean
      }
      disable_room_totp: {
        Args: { p_room_id: string; p_code: string }
        Returns: boolean
      }
      begin_totp_replacement: {
        Args: {
          p_room_id: string
          p_new_secret_hex: string
          p_new_code: string
          p_current_code?: string | null
          p_recovery_code?: string | null
        }
        Returns: boolean
      }
      confirm_totp_replacement: {
        Args: { p_room_id: string; p_new_code: string }
        Returns: boolean
      }
      cancel_totp_replacement: { Args: { p_room_id: string }; Returns: boolean }
      create_room: {
        Args: {
          p_encryption_enabled?: boolean
          p_name: string
          p_password: string
          p_recovery_phrase: string
        }
        Returns: { id: string; room_code: string }
      }
      distribute_key_packages: {
        Args: {
          p_room_id: string
          p_message: string
          p_key_version: string
          p_ephemeral_public_key: string
          p_packages: unknown
        }
        Returns: string
      }
      admin_key_package_status: {
        Args: { p_room_id: string; p_key_version: string }
        Returns: {
          recipient_user_id: string
          imported_at: string | null
          created_at: string
        }[]
      }
      is_room_admin: { Args: { p_room_id: string }; Returns: boolean }
      is_room_member: { Args: { p_room_id: string }; Returns: boolean }
      is_site_admin_user: { Args: { p_user_id?: string }; Returns: boolean }
      is_protected_room: { Args: { p_room_id: string }; Returns: boolean }
      generate_recovery_codes: { Args: { p_room_id: string }; Returns: string[] }
      confirm_recovery_codes_saved: {
        Args: { p_room_id: string; p_code: string }
        Returns: boolean
      }
      use_recovery_code: { Args: { p_room_id: string; p_code: string }; Returns: string }
      cancel_recovery: { Args: { p_alert_id: string }; Returns: boolean }
      list_recovery_alerts: {
        Args: { p_room_id: string }
        Returns: {
          id: string
          method: string
          status: string
          created_at: string
          completes_at: string | null
        }[]
      }
      start_admin_session: { Args: { p_room_id: string }; Returns: string }
      touch_admin_session: { Args: { p_session_id: string }; Returns: string }
      end_admin_session: { Args: { p_session_id: string }; Returns: boolean }
      record_step_up: { Args: { p_session_id: string; p_tier: string; p_code: string }; Returns: boolean }
      check_step_up: { Args: { p_session_id: string; p_tier: string }; Returns: boolean }
      join_room: {
        Args: { p_password: string; p_room_id: string; p_totp_code?: string | null }
        Returns: string
      }
      kick_room_member: {
        Args: { p_room_id: string; p_user_id: string }
        Returns: boolean
      }
      unban_room_member: {
        Args: { p_room_id: string; p_user_id: string }
        Returns: boolean
      }
      reclaim_admin: {
        Args: { p_recovery_phrase: string; p_room_id: string; p_totp_code?: string | null }
        Returns: string
      }
      verify_identity_totp: { Args: { p_secret_hex: string; p_code: string }; Returns: boolean }
      room_has_identity_totp: { Args: { p_room_id: string }; Returns: boolean }
      enable_identity_totp: {
        Args: { p_room_id: string; p_secret_hex: string; p_code: string }
        Returns: boolean
      }
      disable_identity_totp: { Args: { p_room_id: string; p_code: string }; Returns: boolean }
      rotate_message_content: {
        Args: { p_room_id: string; p_updates: unknown }
        Returns: number
      }
      set_room_encryption: {
        Args: { p_enabled: boolean; p_room_id: string }
        Returns: boolean
      }
      set_recovery_phrase: {
        Args: { p_recovery_phrase: string; p_room_id: string }
        Returns: boolean
      }
      shares_room_with: { Args: { _user_id: string }; Returns: boolean }
      update_presence: { Args: Record<string, never>; Returns: undefined }
      cleanup_inactive_users: {
        Args: { p_days: number; p_dry_run?: boolean }
        Returns: {
          deleted_count: number
          recycled_tags: number
          marked_count: number
          dry_run: boolean
        }[]
      }
      get_inactive_user_count: {
        Args: { p_days: number }
        Returns: {
          inactive_profiles: number
          recycled_tags_available: number
        }[]
      }
      set_prevent_deletion: { Args: { p_prevent: boolean }; Returns: boolean }
      site_admin_delete_room: { Args: { p_room_id: string }; Returns: boolean }
      site_admin_list_rooms: {
        Args: never
        Returns: {
          last_activity: string
          member_count: number
          message_count: number
          room_id: string
          room_code: string
          room_name: string
        }[]
      }
      can_create_anon_session: {
        Args: never
        Returns: boolean
      }
      check_ip_rate_limit: {
        Args: { p_action: string; p_max?: number; p_window_minutes?: number }
        Returns: boolean
      }
      get_client_ip: {
        Args: never
        Returns: string
      }
      unban_room_ip: {
        Args: { p_room_id: string; p_ip_hash: string }
        Returns: boolean
      }
      admin_list_ip_bans: {
        Args: { p_room_id: string }
        Returns: {
          ip_hash: string
          banned_at: string
          expires_at: string
        }[]
      }
      resolve_room_by_code: {
        Args: { p_code: string }
        Returns: string
      }
      verify_room_password: {
        Args: { p_room_id: string; p_password: string }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

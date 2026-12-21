-- Batch 5: M-3 — prevent forged announcements and outside links.
--
-- 1. Replace the table-wide INSERT grant on messages with a column-level
--    grant that excludes is_announcement and announcement_data. Only the
--    SECURITY DEFINER key-distribution function can create announcements.
-- 2. Add CHECK constraints so media_path and avatar_path can never
--    contain "://" — preventing outside links from being stored as
--    attachment paths or avatar paths.
-- 3. Revoke the direct INSERT on is_announcement/announcement_data that
--    migration 17 granted to authenticated.

BEGIN;

-- ── 1. Column-level INSERT grant on messages ───────────────────────
-- Revoke the old table-wide grant first.
REVOKE INSERT ON public.messages FROM authenticated;

-- Grant INSERT only on the columns a regular member needs.
-- is_announcement and announcement_data are excluded — only the
-- SECURITY DEFINER function (distribute_key_package) sets those.
GRANT INSERT (
  room_id,
  sender_name,
  sender_user_id,
  content,
  media_path,
  media_type,
  media_encrypted,
  file_name,
  file_size,
  duration_seconds
) ON public.messages TO authenticated;

-- Keep SELECT on all columns (members need to read announcements).
GRANT SELECT ON public.messages TO authenticated;

-- Revoke direct column INSERT on announcement columns from migration 17.
REVOKE INSERT (is_announcement, announcement_data) ON public.messages FROM authenticated;

-- ── 2. CHECK: media_path must not contain "://" ───────────────────
-- A legitimate media_path is a storage path like "room-uuid/filename"
-- or an avatar path like "avatars/user-uuid/filename". It must never
-- be a full URL (http://evil.example/...).
ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_media_path_no_url_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_media_path_no_url_check
  CHECK (media_path IS NULL OR media_path NOT LIKE '%://%');

-- ── 3. CHECK: avatar_path must not contain "://" ──────────────────
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_avatar_path_no_url_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_avatar_path_no_url_check
  CHECK (avatar_path IS NULL OR avatar_path NOT LIKE '%://%');

NOTIFY pgrst, 'reload schema';
COMMIT;

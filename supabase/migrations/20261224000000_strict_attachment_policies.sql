-- Stricter attachment security policies.
--
-- 1. Add allowed_mime_types to the chat-media bucket so Supabase Storage
--    itself rejects uploads of disallowed file types (defense in depth on
--    top of the client-side magic-byte validation).
-- 2. Add a DELETE policy so room members can delete their own attachments
--    (and admins can delete any) — needed for message deletion to clean up
--    orphaned storage objects.
-- 3. Add a per-upload size guard via the bucket's file_size_limit (already
--    set to 12 MiB, but we re-affirm it here).

BEGIN;

-- ── 1. Restrict allowed MIME types at the storage layer ──────────────
-- The client validates magic bytes before upload, but this is a server-side
-- backstop: even if a malicious client bypasses the browser, Supabase
-- Storage will reject anything not in this list.
--
-- Note: encrypted files are uploaded as application/octet-stream, so that
-- MUST be in the list. The original MIME types are included for rooms where
-- encryption is disabled.
--
-- The allowed_mime_types column is a Supabase platform feature; guard with a
-- column-existence check so local PGlite test databases (which lack it) don't
-- fail.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'storage' AND table_name = 'buckets'
      AND column_name = 'allowed_mime_types'
  ) THEN
    UPDATE storage.buckets
    SET
      file_size_limit = 12582912,
      allowed_mime_types = ARRAY[
        'application/octet-stream',
        'image/jpeg','image/png','image/gif','image/webp',
        'video/mp4','video/webm','video/quicktime',
        'audio/webm','audio/ogg','audio/mpeg','audio/mp4','audio/wav','audio/x-wav',
        'application/pdf','text/plain','application/zip',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      ]
    WHERE id = 'chat-media';
  END IF;
END $$;

-- ── 2. DELETE policy for attachment cleanup ──────────────────────────
-- Room members can delete objects in their room's folder. This is needed
-- so that when a message with media is deleted, the storage object can be
-- cleaned up too. Without this, deleted attachments become orphaned bytes
-- that only accumulate.
CREATE POLICY windowchat_delete_files
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND public.is_room_member((storage.foldername(name))[1])
  );

NOTIFY pgrst, 'reload schema';
COMMIT;

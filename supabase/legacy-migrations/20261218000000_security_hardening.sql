-- Security hardening: message length limit + auth_attempts cleanup.
--
-- 1. Add a CHECK constraint on messages.content so even a client that
--    bypasses the JavaScript send guard cannot store more than 10,000
--    characters. Encrypted ciphertext is longer than plaintext, so the
--    limit is generous enough to hold the encrypted form of a 10 KB message.
-- 2. Add a pg_cron job to periodically purge expired auth_attempts rows
--    (the cleanup function exists but was never scheduled).

BEGIN;

-- ── 1. Message content length limit ───────────────────────────────
-- The app enforces 10,000 chars client-side; encrypted ciphertext for a
-- 10 KB message is roughly 13.5 KB (base64 overhead + IV + JSON wrapper).
-- 20,000 chars gives comfortable headroom while still preventing abuse.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'messages_content_length_check'
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT messages_content_length_check
      CHECK (content IS NULL OR length(content) <= 20000);
  END IF;
END $$;

-- ── 2. Schedule auth_attempts cleanup (if pg_cron is available) ────
-- The cleanup_auth_attempts() function removes rows older than 30 minutes.
-- Schedule it to run every 5 minutes if the pg_cron extension exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'cleanup_auth_attempts'
    ) THEN
      PERFORM cron.schedule(
        'cleanup_auth_attempts',
        '*/5 * * * *',
        $$SELECT public.cleanup_auth_attempts();$$
      );
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

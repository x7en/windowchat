-- L-1: Re-issue migration 18's statements with distinct dollar-quote tags
-- so PGlite (and any other parser that can't handle nested $$) can apply it.
--
-- Migration 20261218000000_security_hardening.sql uses nested $$ inside
-- DO $$ ... $$ blocks, which breaks PGlite. The original migration is
-- applied correctly on live Supabase, so this migration is idempotent:
-- it re-creates the constraint and cron job only if they don't exist.

BEGIN;

-- ── 1. Message content length limit ───────────────────────────────
DO $len$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'messages_content_length_check'
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT messages_content_length_check
      CHECK (content IS NULL OR length(content) <= 20000);
  END IF;
END $len$;

-- ── 2. Schedule auth_attempts cleanup (if pg_cron is available) ────
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'cleanup_auth_attempts'
    ) THEN
      PERFORM cron.schedule(
        'cleanup_auth_attempts',
        '*/5 * * * *',
        $job$SELECT public.cleanup_auth_attempts();$job$
      );
    END IF;
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: alert trigger safety net (Batch I2)
-- Purpose:   The H7 trigger (migration 20270203) had no exception handler.
--            If the email call ever failed (pg_net switched off, network
--            error, etc.) the error propagated and cancelled the INSERT
--            into polaris_recovery_alerts — taking the whole recovery
--            attempt with it. Recovery is the one thing that must never
--            be blocked.
--
--            This replaces the trigger function so that:
--            1. A failed email call only writes a WARNING to the log;
--               the alert row and the recovery go through.
--            2. No email is sent without a non-empty webhook secret.
--            3. A trailing slash on the base URL is trimmed.
--            4. A NOTICE is raised when pg_net is missing, so the person
--               running the file knows no email will be sent.
--
-- Safe to run twice:  YES (CREATE OR REPLACE is idempotent).
-- Touches data:       NO.
-- Affects live DB:    only when the owner runs it (after the usual backup).
-- How to undo:        Re-run migration 20270203 to restore the old function.
-- ─────────────────────────────────────────────────────────────────────────────

-- Replace the trigger function. plpgsql resolves net.http_post at runtime,
-- so this works even where pg_net is not installed (PGlite, or a project
-- that hasn't enabled it yet). The function body never raises an unhandled
-- exception — it always RETURN NEW.
CREATE OR REPLACE FUNCTION public.send_recovery_alert_webhook()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $func$
DECLARE
  v_base_url text;
  v_secret   text;
BEGIN
  -- Everything that can go wrong sits inside this inner block. Whatever
  -- happens in here, the alert row is kept and the caller carries on.
  BEGIN
    SELECT value INTO v_base_url FROM public.app_settings WHERE key = 'supabase_functions_url';
    SELECT value INTO v_secret   FROM public.app_settings WHERE key = 'recovery_webhook_secret';

    IF v_base_url IS NULL OR v_secret IS NULL OR v_secret = '' THEN
      RAISE WARNING 'recovery alert email NOT sent: app_settings needs supabase_functions_url and recovery_webhook_secret';
      RETURN NEW;
    END IF;

    PERFORM net.http_post(
      url     := rtrim(v_base_url, '/') || '/recovery-alert',
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'x-webhook-secret', v_secret),
      body    := jsonb_build_object('type', 'INSERT', 'table', 'polaris_recovery_alerts',
                                    'schema', 'public', 'record', to_jsonb(NEW))
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'recovery alert email NOT sent: %', SQLERRM;
  END;
  RETURN NEW;
END;
$func$;

REVOKE ALL ON FUNCTION public.send_recovery_alert_webhook() FROM PUBLIC, anon, authenticated;

-- Create or replace the trigger. On PGlite (no pg_net) this is skipped
-- with a NOTICE so the person running the file knows no email will fire.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    DROP TRIGGER IF EXISTS trigger_recovery_alert_webhook ON public.polaris_recovery_alerts;
    CREATE TRIGGER trigger_recovery_alert_webhook
      AFTER INSERT ON public.polaris_recovery_alerts
      FOR EACH ROW EXECUTE FUNCTION public.send_recovery_alert_webhook();
  ELSE
    RAISE NOTICE 'pg_net is NOT enabled: the alert email trigger was not created. Turn pg_net on (Database > Extensions) and run this file again. Until then NO alert email is sent.';
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';

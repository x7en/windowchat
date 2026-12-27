-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: wire the recovery alert email trigger (Batch H7)
-- Purpose:   The Edge Function (recovery-alert) is deployed and hardened (G8),
--            but nothing calls it. This creates a trigger on
--            polaris_recovery_alerts that fires the Edge Function via pg_net
--            whenever a new alert row is inserted.
--
--            The trigger sends the x-webhook-secret header so the Edge
--            Function can verify the call (fail-closed when the secret is set).
--
--            pg_net is a Supabase extension. It is NOT available in PGlite,
--            so the trigger creation is wrapped in a DO block that checks
--            for the extension. On PGlite (tests) it is a no-op. On Supabase
--            (live) it creates the trigger.
--
-- Safe to run twice:  YES (DROP TRIGGER IF EXISTS + CREATE).
-- Touches data:       NO.
-- Affects live DB:    only when the owner runs it (after the usual backup).
--
-- Before running:
--   SELECT extname FROM pg_extension WHERE extname = 'pg_net';
--   -- On Supabase: 'pg_net'. On PGlite: no row.
--
-- After running (on Supabase):
--   INSERT INTO polaris_recovery_alerts (...) fires the Edge Function.
--
-- How to undo: DROP TRIGGER IF EXISTS trigger_recovery_alert_webhook ON
--              public.polaris_recovery_alerts;
-- ─────────────────────────────────────────────────────────────────────────────

-- The Edge Function URL is constructed from the project URL. The owner must
-- set supabase_functions_url in app_settings to the project's Edge Function
-- base URL (e.g. https://abcdefg.supabase.co/functions/v1).
-- The webhook secret is read from app_settings key 'recovery_webhook_secret'.

DO $$
BEGIN
  -- Only create the trigger if pg_net is available (Supabase, not PGlite).
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    -- Ensure the net extension schema is accessible.
    CREATE SCHEMA IF NOT EXISTS net;

    DROP TRIGGER IF EXISTS trigger_recovery_alert_webhook ON public.polaris_recovery_alerts;

    CREATE OR REPLACE FUNCTION public.send_recovery_alert_webhook()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = ''
    AS $func$
    DECLARE
      v_base_url text;
      v_secret text;
      v_url text;
    BEGIN
      SELECT value INTO v_base_url FROM public.app_settings WHERE key = 'supabase_functions_url';
      SELECT value INTO v_secret FROM public.app_settings WHERE key = 'recovery_webhook_secret';
      IF v_base_url IS NULL THEN
        RETURN NEW;  -- URL not configured yet — silently skip.
      END IF;
      v_url := v_base_url || '/recovery-alert';
      -- pg_net: POST to the Edge Function with the webhook secret header.
      PERFORM net.http_post(
        url := v_url,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-webhook-secret', COALESCE(v_secret, '')
        ),
        body := jsonb_build_object(
          'type', 'INSERT',
          'table', 'polaris_recovery_alerts',
          'schema', 'public',
          'record', to_jsonb(NEW)
        )
      );
      RETURN NEW;
    END;
    $func$;

    CREATE TRIGGER trigger_recovery_alert_webhook
      AFTER INSERT ON public.polaris_recovery_alerts
      FOR EACH ROW
      EXECUTE FUNCTION public.send_recovery_alert_webhook();

  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

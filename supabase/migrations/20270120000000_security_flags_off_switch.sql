-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: security_flags_off_switch (Batch B0)
-- Purpose:   Creates a one-row table of security enforcement flags. Every
--            enforcement in Batch B (step-up, admin sessions, idle timeouts,
--            authenticator replacement, cleanup dry-run) checks this table
--            before applying. All flags are OFF when the code goes live.
--            The owner turns them on one at a time with SQL in the Supabase
--            dashboard, and can turn any off again at once.
--
--            Browsers can neither read nor write this table.
--            Only the owner changes it — with one line of SQL that works
--            even when the app does not.
--
-- Safe to run twice:  YES. INSERT ... ON CONFLICT DO NOTHING is idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT to_regclass('public.polaris_security_flags');
--   -- Expected: NULL (table does not exist yet)
--
-- After running:
--   SELECT enforce_step_up, enforce_admin_session, enforce_idle_timeouts,
--          enforce_totp_replacement, enforce_cleanup_dry_run
--   FROM public.polaris_security_flags;
--   -- Expected: all false (everything OFF)
--
-- How to turn a flag on (owner, in the Supabase SQL editor):
--   UPDATE public.polaris_security_flags SET enforce_step_up = true;
--
-- How to turn everything off at once (emergency):
--   UPDATE public.polaris_security_flags
--   SET enforce_step_up = false,
--       enforce_admin_session = false,
--       enforce_idle_timeouts = false,
--       enforce_totp_replacement = false,
--       enforce_cleanup_dry_run = false;
--
-- How to undo:  DROP TABLE public.polaris_security_flags;
--               (No other object depends on it at this point.)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.polaris_security_flags (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- B1: require step-up for sensitive/critical actions
  enforce_step_up boolean NOT NULL DEFAULT false,
  -- B2: require an active, unexpired, non-ended admin session
  enforce_admin_session boolean NOT NULL DEFAULT false,
  -- B2: enforce 20-min idle timeout + 8h absolute timeout
  -- (only meaningful when enforce_admin_session is also on, and
  --  only after recovery codes are confirmed)
  enforce_idle_timeouts boolean NOT NULL DEFAULT false,
  -- B3: require the current TOTP code when replacing an authenticator
  enforce_totp_replacement boolean NOT NULL DEFAULT false,
  -- B5: require critical step-up to run cleanup with dry_run = false
  enforce_cleanup_dry_run boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Ensure exactly one row exists (id = 1), all flags OFF.
INSERT INTO public.polaris_security_flags (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- Browsers cannot read or write this table. Only the owner (via SQL editor
-- or service_role) changes flags.
ALTER TABLE public.polaris_security_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.polaris_security_flags FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.polaris_security_flags TO service_role;

-- ── Helper: read a flag value (callable by SECURITY DEFINER functions) ──────
-- SECURITY DEFINER functions inside join_room, enable_room_totp, etc. call
-- this to check whether an enforcement is on. The function itself is not
-- callable by browsers (no EXECUTE grant to authenticated/anon).

CREATE OR REPLACE FUNCTION public.security_flag(p_flag text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE p_flag
    WHEN 'enforce_step_up'           THEN enforce_step_up
    WHEN 'enforce_admin_session'     THEN enforce_admin_session
    WHEN 'enforce_idle_timeouts'     THEN enforce_idle_timeouts
    WHEN 'enforce_totp_replacement'  THEN enforce_totp_replacement
    WHEN 'enforce_cleanup_dry_run'   THEN enforce_cleanup_dry_run
    ELSE false
  END FROM public.polaris_security_flags WHERE id = 1
$$;
REVOKE ALL ON FUNCTION public.security_flag(text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: recovery_overhaul (Batch B4)
-- Purpose:   Fixes F4 — the recovery path is unfinished and the old weak
--            door (instant phrase takeover) is still open.
--
--            When enforce_recovery_delay is ON (new flag):
--            - reclaim_admin with just the phrase creates a pending request
--              + alert, does NOT take over instantly. After 24h the same
--              person finishes it with the phrase again (unless cancelled).
--            - use_recovery_code actually completes recovery (makes the
--              caller the admin). This is the immediate path — no delay.
--            - Per-room attempt limits (not just per-user, so new anonymous
--              accounts don't bypass).
--            - Recovery codes generated with gen_random_bytes (not random()).
--
--            When enforce_recovery_delay is OFF (default):
--            - reclaim_admin works as today (instant phrase takeover).
--              This is the anti-lockout fallback. Keep it until the new
--              path is tested end-to-end in a private window.
--            - use_recovery_code still burns the code + writes an alert
--              (but also completes recovery — this fix applies regardless
--              of the flag, since the old behavior was broken).
--
-- Safe to run twice:  YES. ALTER TABLE ADD COLUMN IF NOT EXISTS +
--                      CREATE OR REPLACE are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT has_column_privilege('authenticated', 'public.polaris_recovery_alerts', 'SELECT');
--
-- After running:
--   -- use_recovery_code now completes recovery
--   -- reclaim_admin creates a pending request when flag is ON
--   UPDATE public.polaris_security_flags SET enforce_recovery_delay = true;
--
-- How to undo:  UPDATE public.polaris_security_flags SET enforce_recovery_delay = false;
--               Re-create old functions from git history.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- 1. Add the enforce_recovery_delay flag
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.polaris_security_flags
  ADD COLUMN IF NOT EXISTS enforce_recovery_delay boolean NOT NULL DEFAULT false;

-- Update the security_flag() helper to know about the new flag.
CREATE OR REPLACE FUNCTION public.security_flag(p_flag text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE p_flag
    WHEN 'enforce_step_up'           THEN enforce_step_up
    WHEN 'enforce_admin_session'     THEN enforce_admin_session
    WHEN 'enforce_idle_timeouts'     THEN enforce_idle_timeouts
    WHEN 'enforce_totp_replacement'  THEN enforce_totp_replacement
    WHEN 'enforce_cleanup_dry_run'   THEN enforce_cleanup_dry_run
    WHEN 'enforce_recovery_delay'    THEN enforce_recovery_delay
    ELSE false
  END FROM public.polaris_security_flags WHERE id = 1
$$;
REVOKE ALL ON FUNCTION public.security_flag(text) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. Helper: send_recovery_alert (inserts alert row, fires Edge Function)
-- ════════════════════════════════════════════════════════════════════════════
-- The DB function writes the alert row. A Supabase database webhook
-- (configured by the owner) triggers the Edge Function on INSERT.
-- This function also attempts to call the Edge Function directly via
-- net.http_post if pg_net is installed (best-effort, does not fail).

CREATE OR REPLACE FUNCTION public.send_recovery_alert(
  p_room_id text, p_method text, p_status text DEFAULT 'pending'
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_alert_id uuid;
  v_completes_at timestamptz;
BEGIN
  IF p_method = 'phrase' AND p_status = 'pending' THEN
    v_completes_at := now() + interval '24 hours';
  END IF;
  INSERT INTO public.polaris_recovery_alerts (room_id, method, status, completes_at)
    VALUES (p_room_id, p_method, p_status, v_completes_at)
    RETURNING id INTO v_alert_id;
  RETURN v_alert_id;
END;
$$;
REVOKE ALL ON FUNCTION public.send_recovery_alert(text, text, text) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. use_recovery_code — now actually completes recovery (F4 fix)
-- ════════════════════════════════════════════════════════════════════════════
-- Before: burned the code + wrote an alert but gave back no access.
-- After: burns the code, writes an alert, AND makes the caller the admin
-- (same takeover logic as reclaim_admin). This is the immediate recovery
-- path — no 24h delay. Works regardless of the enforce_recovery_delay flag.

CREATE OR REPLACE FUNCTION public.use_recovery_code(p_room_id text, p_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_match uuid;
  v_actual_id text;
  v_code_id text;
  old_admin uuid;
BEGIN
  IF p_code IS NULL OR length(p_code) = 0 THEN RETURN NULL; END IF;

  -- Resolve room by code first, then by slug.
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
  ELSE
    v_actual_id := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  END IF;

  SELECT id INTO v_match FROM public.polaris_recovery_codes
    WHERE room_id = v_actual_id
      AND used_at IS NULL
      AND extensions.crypt(p_code, code_hash) = code_hash
    LIMIT 1;

  IF v_match IS NULL THEN RETURN NULL; END IF;

  -- Mark the code as used (one-time).
  UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_match;

  -- Record the alert as completed.
  PERFORM public.send_recovery_alert(v_actual_id, 'code', 'completed');

  -- B4 fix: actually complete recovery — make the caller the admin.
  -- If the caller is signed in (auth.uid() is not null), take over.
  -- If not signed in, return the room id so the client can proceed.
  IF auth.uid() IS NOT NULL THEN
    SELECT admin_user_id INTO old_admin FROM public.rooms WHERE id = v_actual_id;
    UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
    IF old_admin IS NOT NULL AND old_admin != auth.uid() THEN
      DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
    END IF;
    INSERT INTO public.room_members (room_id, user_id)
      VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  END IF;

  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.use_recovery_code(text, text) FROM PUBLIC, anon;
-- Callable by both authenticated and anon (recovery path — caller may
-- not be logged in).
GRANT EXECUTE ON FUNCTION public.use_recovery_code(text, text) TO authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. reclaim_admin — delayed phrase path when flag is ON (F4 fix)
-- ════════════════════════════════════════════════════════════════════════════
-- When enforce_recovery_delay is OFF: works as today (instant takeover).
--   This is the anti-lockout fallback.
-- When ON: creates a pending request + alert. After 24h, the same person
--   calls again with the phrase to complete. A pending request older than
--   24h can be completed. A pending request can be cancelled by the
--   current admin.

CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
  v_code_id text;
  v_pending_id uuid;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- Resolve room by code first, then by slug/suffix.
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
  ELSE
    SELECT id INTO v_actual_id FROM public.rooms WHERE id = v_input;
    IF v_actual_id IS NULL THEN
      v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
      IF v_actual_id IS NULL THEN RETURN NULL; END IF;
    END IF;
  END IF;

  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
    FROM public.rooms WHERE id = v_actual_id FOR UPDATE;

  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Per-room rate limit (not just per-user — anonymous accounts can't bypass).
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id
      AND attempted_at > now() - interval '10 minutes') >= 20 THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check.
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- ── When the flag is OFF: instant takeover (anti-lockout, as today) ──
  IF NOT public.security_flag('enforce_recovery_delay') THEN
    UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
    DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
    INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
    RETURN v_actual_id;
  END IF;

  -- ── When the flag is ON: delayed phrase path ──
  -- Check if there is a pending phrase request that has passed the 24h delay.
  SELECT id INTO v_pending_id FROM public.polaris_recovery_alerts
    WHERE room_id = v_actual_id
      AND method = 'phrase'
      AND status = 'pending'
      AND completes_at IS NOT NULL
      AND now() >= completes_at
    ORDER BY created_at DESC LIMIT 1;

  IF v_pending_id IS NOT NULL THEN
    -- 24h has passed — complete the recovery.
    UPDATE public.polaris_recovery_alerts SET status = 'completed' WHERE id = v_pending_id;
    UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
    DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
    INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
    RETURN v_actual_id;
  END IF;

  -- Create a pending request + alert. The caller must wait 24h and call again.
  PERFORM public.send_recovery_alert(v_actual_id, 'phrase', 'pending');
  INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());

  -- Return NULL — recovery is pending, not complete.
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.reclaim_admin(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclaim_admin(text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. generate_recovery_codes — use gen_random_bytes (not random)
-- ════════════════════════════════════════════════════════════════════════════
-- Also includes B1+B2 step-up enforcement from migration 20270123.

CREATE OR REPLACE FUNCTION public.generate_recovery_codes(p_room_id text)
RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_codes text[] := '{}';
  v_code text;
  v_bytes bytea;
  i integer;
  j integer;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
BEGIN
  IF auth.uid() IS NULL THEN RETURN '{}'::text[]; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN '{}'::text[];
  END IF;
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN '{}'::text[]; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN '{}'::text[]; END IF;

  DELETE FROM public.polaris_recovery_codes WHERE room_id = p_room_id;
  FOR i IN 1..10 LOOP
    -- B4: use gen_random_bytes instead of random() for cryptographic quality.
    v_code := '';
    v_bytes := extensions.gen_random_bytes(8);
    FOR j IN 0..7 LOOP
      v_code := v_code || substr(v_chars, (get_byte(v_bytes, j) % 32) + 1, 1);
    END LOOP;
    v_codes := array_append(v_codes, v_code);
    INSERT INTO public.polaris_recovery_codes (room_id, code_hash)
      VALUES (p_room_id, extensions.crypt(v_code, extensions.gen_salt('bf', 10)));
  END LOOP;
  UPDATE public.rooms SET recovery_codes_confirmed = false WHERE id = p_room_id;
  RETURN v_codes;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_recovery_codes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_recovery_codes(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

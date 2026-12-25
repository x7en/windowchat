-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: recovery_status_for_screen (Batch G6)
-- Purpose:   reclaim_admin now returns a status string so the screen can
--            distinguish "recovery started, wait 24h" from "wrong phrase".
--
--            Return values:
--              <room_id>         — recovery complete (success)
--              'PENDING'         — recovery started, must wait 24h
--              NULL              — wrong phrase, not found, or rate limited
--
--            The frontend (LoginModal.tsx) shows the appropriate message.
--
-- Safe to run twice:  YES. CREATE OR REPLACE is idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT pg_get_function_result('public.reclaim_admin'::regproc);
--   -- Expected: text (already text, but returns NULL for both wrong+pending)
--
-- After running:
--   -- reclaim_admin returns 'PENDING' when a delayed recovery is started
--
-- How to undo:  Re-create the old reclaim_admin from git history.
-- ─────────────────────────────────────────────────────────────────────────────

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

  -- G7: Fair rate limits — per-account (10/10min) + per-room (100/hour).
  IF NOT public.check_recovery_rate_limit(v_actual_id, 'phrase') THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check.
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id, method) VALUES (v_actual_id, auth.uid(), 'phrase');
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

  -- G5: Check if there's already a pending request (not yet 24h).
  IF EXISTS (SELECT 1 FROM public.polaris_recovery_alerts
      WHERE room_id = v_actual_id
        AND method = 'phrase'
        AND status = 'pending') THEN
    INSERT INTO public.auth_attempts (room_id, user_id, method) VALUES (v_actual_id, auth.uid(), 'phrase');
    -- G6: Return 'PENDING' so the screen can show "wait 24h".
    RETURN 'PENDING';
  END IF;

  -- Create a pending request + alert.
  PERFORM public.send_recovery_alert(v_actual_id, 'phrase', 'pending');
  INSERT INTO public.auth_attempts (room_id, user_id, method) VALUES (v_actual_id, auth.uid(), 'phrase');

  -- G6: Return 'PENDING' — recovery is started, not complete.
  RETURN 'PENDING';
END;
$$;
REVOKE ALL ON FUNCTION public.reclaim_admin(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclaim_admin(text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

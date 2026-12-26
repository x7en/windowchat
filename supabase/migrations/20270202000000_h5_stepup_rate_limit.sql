-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: count and limit wrong step-up guesses (Batch H5)
-- Purpose:   Wrong guesses at record_step_up, begin_totp_replacement,
--            begin_identity_totp_replacement, disable_room_totp and
--            disable_identity_totp are not counted or limited: 300 wrong
--            Key A guesses were all answered, nothing logged.
--            disable_identity_totp needs no session at all.
--
--            This adds:
--              - check_stepup_rate_limit(room): 10 wrong tries per 10 min
--                per account (method 'stepup'). A wrong try is logged to
--                auth_attempts; a right one is not.
--              - Rate limiting in the five functions above.
--              - Session + critical step-up guard on disable_identity_totp
--                (it had none).
--              - REVOKE EXECUTE on cleanup_auth_attempts() FROM anon
--                (anyone could trigger the prune).
--
-- Safe to run twice:  YES (CREATE OR REPLACE / REVOKE are repeatable).
-- Touches data:       NO. No rows are changed (auth_attempts is only
--                      written at runtime by the functions).
-- Affects live DB:    only when the owner runs it (after the usual backup).
--
-- Before running:
--   SELECT count(*) FROM auth_attempts WHERE method = 'stepup';
--   -- Expected: 0 (new method, no rows yet)
-- After running:
--   11 wrong guesses in 10 min → the 11th returns false without checking
--   the code, and auth_attempts shows 10 rows with method='stepup'.
-- How to undo: re-create the old function bodies from migrations 20270126
--   and 20270129, and DROP FUNCTION check_stepup_rate_limit.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- H5-a: check_stepup_rate_limit — per-account cap on wrong code guesses
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.check_stepup_rate_limit(p_room_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- Per-account: max 10 wrong step-up attempts per 10 minutes (any room).
  SELECT count(*) INTO v_account_count
    FROM public.auth_attempts
    WHERE user_id = auth.uid()
      AND method = 'stepup'
      AND attempted_at > now() - interval '10 minutes';

  RETURN v_account_count < 10;
END;
$$;
REVOKE ALL ON FUNCTION public.check_stepup_rate_limit(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_stepup_rate_limit(text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H5-b: record_step_up — rate-limit wrong guesses, log to auth_attempts
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.record_step_up(p_session_id uuid, p_tier text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_room_id text;
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF p_code IS NULL OR length(p_code) = 0 THEN RETURN false; END IF;

  -- H5: rate-limit wrong guesses before checking the code.
  IF NOT public.check_stepup_rate_limit(NULL) THEN RETURN false; END IF;

  -- Look up the session (must belong to the caller and be active).
  SELECT room_id INTO v_room_id FROM public.polaris_admin_sessions
    WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  IF v_room_id IS NULL THEN RETURN false; END IF;

  -- Get the room's TOTP secret.
  SELECT totp_secret INTO v_secret FROM public.rooms WHERE id = v_room_id;
  IF v_secret IS NULL THEN RETURN false; END IF;

  -- Verify the code inside SQL (replay-protected).
  IF NOT public.verify_totp_code(v_secret, p_code) THEN
    -- H5: log the wrong guess.
    INSERT INTO public.auth_attempts (room_id, user_id, method)
    VALUES (v_room_id, auth.uid(), 'stepup');
    RETURN false;
  END IF;

  -- Record the step-up.
  IF p_tier = 'sensitive' THEN
    UPDATE public.polaris_admin_sessions
      SET step_up_at = now(), last_active_at = now()
      WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  ELSIF p_tier = 'critical' THEN
    UPDATE public.polaris_admin_sessions
      SET step_up_at = now(), critical_step_up_at = now(), last_active_at = now()
      WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  ELSE
    RETURN false;
  END IF;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.record_step_up(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_step_up(uuid, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H5-c: begin_totp_replacement — rate-limit + log wrong current-code guesses
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.begin_totp_replacement(
  p_room_id text,
  p_new_secret_hex text,
  p_new_code text,
  p_current_code text DEFAULT NULL,
  p_recovery_code text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_existing_secret text;
  v_recovery_match uuid;
  v_current_ok boolean := false;
  v_recovery_ok boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;

  -- H5: rate-limit wrong guesses before checking codes.
  IF NOT public.check_stepup_rate_limit(p_room_id) THEN RETURN false; END IF;

  -- Get the existing secret.
  SELECT totp_secret INTO v_existing_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_existing_secret IS NULL THEN RETURN false; END IF;

  -- G1: require active session when the flag is ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;

  -- Verify the NEW code (proves the admin has the new secret in their app).
  IF NOT public.verify_totp_code(p_new_secret_hex, p_new_code) THEN
    RETURN false;
  END IF;

  -- Verify the CURRENT code (proves knowledge of the existing secret).
  -- Accept either a current TOTP code OR a recovery code.
  IF p_current_code IS NOT NULL AND public.verify_totp_code(v_existing_secret, p_current_code) THEN
    v_current_ok := true;
  ELSIF p_recovery_code IS NOT NULL THEN
    SELECT id INTO v_recovery_match FROM public.polaris_recovery_codes
      WHERE room_id = p_room_id
        AND used_at IS NULL
        AND extensions.crypt(p_recovery_code, code_hash) = code_hash
      LIMIT 1;
    IF v_recovery_match IS NOT NULL THEN
      v_recovery_ok := true;
    END IF;
  END IF;

  IF NOT v_current_ok AND NOT v_recovery_ok THEN
    -- H5: log the wrong guess.
    INSERT INTO public.auth_attempts (room_id, user_id, method)
    VALUES (p_room_id, auth.uid(), 'stepup');
    RETURN false;
  END IF;

  -- Burn the recovery code if used (one-time use).
  IF v_recovery_ok AND v_recovery_match IS NOT NULL THEN
    UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_recovery_match;
  END IF;

  -- Stage the new secret. Old secret stays valid.
  UPDATE public.rooms SET pending_totp_secret = p_new_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_totp_replacement(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_totp_replacement(text, text, text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H5-d: begin_identity_totp_replacement — rate-limit + log wrong guesses
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.begin_identity_totp_replacement(
  p_room_id text,
  p_new_secret_hex text,
  p_new_code text,
  p_current_code text DEFAULT NULL,
  p_recovery_code text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_existing_secret text;
  v_recovery_match uuid;
  v_current_ok boolean := false;
  v_recovery_ok boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;

  -- H5: rate-limit wrong guesses before checking codes.
  IF NOT public.check_stepup_rate_limit(p_room_id) THEN RETURN false; END IF;

  SELECT identity_totp_secret INTO v_existing_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_existing_secret IS NULL THEN RETURN false; END IF;

  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;

  -- Verify the new code (5-digit identity TOTP).
  IF NOT public.verify_identity_totp(p_new_secret_hex, p_new_code) THEN
    RETURN false;
  END IF;

  -- Verify the current code OR a recovery code.
  IF p_current_code IS NOT NULL AND public.verify_identity_totp(v_existing_secret, p_current_code) THEN
    v_current_ok := true;
  ELSIF p_recovery_code IS NOT NULL THEN
    SELECT id INTO v_recovery_match FROM public.polaris_recovery_codes
      WHERE room_id = p_room_id
        AND used_at IS NULL
        AND extensions.crypt(p_recovery_code, code_hash) = code_hash
      LIMIT 1;
    IF v_recovery_match IS NOT NULL THEN
      v_recovery_ok := true;
    END IF;
  END IF;

  IF NOT v_current_ok AND NOT v_recovery_ok THEN
    -- H5: log the wrong guess.
    INSERT INTO public.auth_attempts (room_id, user_id, method)
    VALUES (p_room_id, auth.uid(), 'stepup');
    RETURN false;
  END IF;

  -- Burn the recovery code if used.
  IF v_recovery_ok AND v_recovery_match IS NOT NULL THEN
    UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_recovery_match;
  END IF;

  UPDATE public.rooms SET pending_identity_totp_secret = p_new_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_identity_totp_replacement(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_identity_totp_replacement(text, text, text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H5-e: disable_room_totp — rate-limit + log wrong guesses
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.disable_room_totp(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- H5: rate-limit wrong guesses before checking the code.
  IF NOT public.check_stepup_rate_limit(p_room_id) THEN RETURN false; END IF;

  SELECT totp_secret INTO v_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_secret IS NULL THEN RETURN false; END IF;
  -- G1: require active session + critical step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN false; END IF;
  IF NOT public.verify_totp_code(v_secret, p_code) THEN
    -- H5: log the wrong guess.
    INSERT INTO public.auth_attempts (room_id, user_id, method)
    VALUES (p_room_id, auth.uid(), 'stepup');
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.disable_room_totp(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disable_room_totp(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H5-f: disable_identity_totp — add session + step-up guard + rate-limit
-- ════════════════════════════════════════════════════════════════════════════
-- T10: this function had NO session or step-up guard. Now it requires an
-- active session + critical step-up when the switches are ON.

CREATE OR REPLACE FUNCTION public.disable_identity_totp(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- H5: rate-limit wrong guesses before checking the code.
  IF NOT public.check_stepup_rate_limit(p_room_id) THEN RETURN false; END IF;

  SELECT identity_totp_secret INTO v_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_secret IS NULL THEN RETURN false; END IF;
  -- H5: require active session + critical step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN false; END IF;
  IF NOT public.verify_identity_totp(v_secret, p_code) THEN
    -- H5: log the wrong guess.
    INSERT INTO public.auth_attempts (room_id, user_id, method)
    VALUES (p_room_id, auth.uid(), 'stepup');
    RETURN false;
  END IF;
  UPDATE public.rooms SET identity_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.disable_identity_totp(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disable_identity_totp(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H5-g: revoke EXECUTE on cleanup_auth_attempts() from anon
-- ════════════════════════════════════════════════════════════════════════════
-- L3c: anyone (including anon) could trigger the prune because default
-- privileges gave anon EXECUTE on all functions.

REVOKE EXECUTE ON FUNCTION public.cleanup_auth_attempts() FROM anon;

NOTIFY pgrst, 'reload schema';

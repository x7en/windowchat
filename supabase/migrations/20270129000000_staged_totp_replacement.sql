-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: staged_totp_replacement (Batch G3)
-- Purpose:   Real staged authenticator replacement:
--              begin_totp_replacement — checks current code OR recovery proof,
--                stores new secret in a staging column. Old secret stays valid.
--              confirm_totp_replacement — checks the new code, swaps.
--            The old B3 approach (refuse replacement when flag is ON) is
--            replaced with this two-step process.
--
--            Switch stays OFF until merged (enforce_totp_replacement flag).
--            With the flag OFF, enable_room_totp works as today (instant swap).
--
-- Safe to run twice:  YES. All statements are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'rooms' AND column_name LIKE '%staging%';
--   -- Expected: 0 rows
--
-- After running:
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'rooms' AND column_name LIKE '%staging%';
--   -- Expected: pending_totp_secret, pending_identity_totp_secret
--
-- How to undo:  ALTER TABLE rooms DROP COLUMN pending_totp_secret;
--               ALTER TABLE rooms DROP COLUMN pending_identity_totp_secret;
--               DROP FUNCTION begin_totp_replacement, confirm_totp_replacement;
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- G3: Add staging columns for pending TOTP secrets
-- ════════════════════════════════════════════════════════════════════════════
-- The old secret stays valid until confirm_totp_replacement swaps it.
-- No SELECT grant — these are only accessible via SECURITY DEFINER functions.

ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS pending_totp_secret text;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS pending_identity_totp_secret text;

-- ════════════════════════════════════════════════════════════════════════════
-- G3: begin_totp_replacement — stage a new Key B (password) secret
-- ════════════════════════════════════════════════════════════════════════════
-- Verifies the current code (from the existing secret) OR a recovery code,
-- then verifies the new code (from the new secret), then stores the new
-- secret in pending_totp_secret. The old totp_secret stays valid.
-- Returns true if the staging was successful.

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
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;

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
    -- Current code verified.
    NULL;
  ELSIF p_recovery_code IS NOT NULL THEN
    -- Check recovery code.
    SELECT id INTO v_recovery_match FROM public.polaris_recovery_codes
      WHERE room_id = p_room_id
        AND used_at IS NULL
        AND extensions.crypt(p_recovery_code, code_hash) = code_hash
      LIMIT 1;
    IF v_recovery_match IS NULL THEN RETURN false; END IF;
    -- Burn the recovery code (one-time use).
    UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_recovery_match;
  ELSE
    RETURN false;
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
-- G3: confirm_totp_replacement — swap Key B secret
-- ════════════════════════════════════════════════════════════════════════════
-- Verifies a code from the PENDING secret, then swaps it into totp_secret
-- and clears the pending column.

CREATE OR REPLACE FUNCTION public.confirm_totp_replacement(
  p_room_id text,
  p_new_code text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_pending_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- Get the pending secret.
  SELECT pending_totp_secret INTO v_pending_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_pending_secret IS NULL THEN RETURN false; END IF;

  -- Verify the code against the pending (new) secret.
  IF NOT public.verify_totp_code(v_pending_secret, p_new_code) THEN
    RETURN false;
  END IF;

  -- Swap: pending becomes the active secret, pending is cleared.
  UPDATE public.rooms
    SET totp_secret = v_pending_secret, pending_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_totp_replacement(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_totp_replacement(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G3: begin_identity_totp_replacement — stage a new Key A (identity) secret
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
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;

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
    NULL;
  ELSIF p_recovery_code IS NOT NULL THEN
    SELECT id INTO v_recovery_match FROM public.polaris_recovery_codes
      WHERE room_id = p_room_id
        AND used_at IS NULL
        AND extensions.crypt(p_recovery_code, code_hash) = code_hash
      LIMIT 1;
    IF v_recovery_match IS NULL THEN RETURN false; END IF;
    UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_recovery_match;
  ELSE
    RETURN false;
  END IF;

  UPDATE public.rooms SET pending_identity_totp_secret = p_new_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_identity_totp_replacement(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_identity_totp_replacement(text, text, text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G3: confirm_identity_totp_replacement — swap Key A secret
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.confirm_identity_totp_replacement(
  p_room_id text,
  p_new_code text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_pending_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  SELECT pending_identity_totp_secret INTO v_pending_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_pending_secret IS NULL THEN RETURN false; END IF;

  IF NOT public.verify_identity_totp(v_pending_secret, p_new_code) THEN
    RETURN false;
  END IF;

  UPDATE public.rooms
    SET identity_totp_secret = v_pending_secret, pending_identity_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_identity_totp_replacement(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_identity_totp_replacement(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G3: cancel_totp_replacement — clear the pending secret (abort)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.cancel_totp_replacement(p_room_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms
    SET pending_totp_secret = NULL, pending_identity_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_totp_replacement(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_totp_replacement(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

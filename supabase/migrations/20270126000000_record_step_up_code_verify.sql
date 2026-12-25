-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: record_step_up_code_verification + admin action guards (Batch G1)
-- Purpose:   G1-a: record_step_up now takes a TOTP code and verifies it
--            inside SQL (replay-protected). The old 2-arg version that
--            trusted the client is dropped.
--
--            G1-b: Add active-session + step-up enforcement to seven more
--            admin actions that were missing it:
--              kick_room_member        → session + sensitive
--              unban_room_ip           → session + sensitive
--              distribute_key_packages → session + critical
--              rotate_message_content  → session + sensitive
--              confirm_recovery_codes_saved → session (code is the proof)
--              enable_room_totp        → session (initial setup, no step-up)
--              disable_room_totp       → session + critical
--
--            With all flags OFF, behavior is exactly as today (anti-lockout).
--
-- Safe to run twice:  YES. All statements are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT pg_get_function_arguments('public.record_step_up'::regproc);
--   -- Expected: p_session_id uuid, p_tier text  (old 2-arg, no code check)
--
-- After running:
--   SELECT pg_get_function_arguments('public.record_step_up'::regproc);
--   -- Expected: p_session_id uuid, p_tier text, p_code text  (verifies code)
--
-- How to undo:  Re-create the old 2-arg record_step_up and the old
--               unguarded admin functions from git history.
--               Or: UPDATE polaris_security_flags SET enforce_step_up=false,
--                   enforce_admin_session=false;
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- G1-a: record_step_up — now verifies the TOTP code inside SQL
-- ════════════════════════════════════════════════════════════════════════════
-- OLD: record_step_up(p_session_id uuid, p_tier text) — trusted the caller
--      to have verified the code separately. Any session owner could call
--      it to self-elevate without a valid TOTP code.
-- NEW: record_step_up(p_session_id uuid, p_tier text, p_code text) —
--      looks up the session → room → totp_secret, verifies the code,
--      then records the step-up. The code is never stored.

DROP FUNCTION IF EXISTS public.record_step_up(uuid, text) CASCADE;

CREATE OR REPLACE FUNCTION public.record_step_up(p_session_id uuid, p_tier text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_room_id text;
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF p_code IS NULL OR length(p_code) = 0 THEN RETURN false; END IF;

  -- Look up the session (must belong to the caller and be active).
  SELECT room_id INTO v_room_id FROM public.polaris_admin_sessions
    WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  IF v_room_id IS NULL THEN RETURN false; END IF;

  -- Get the room's TOTP secret.
  SELECT totp_secret INTO v_secret FROM public.rooms WHERE id = v_room_id;
  IF v_secret IS NULL THEN RETURN false; END IF;

  -- Verify the code inside SQL (replay-protected — the code is checked,
  -- not trusted from the client).
  IF NOT public.verify_totp_code(v_secret, p_code) THEN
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
-- G1-b: kick_room_member — session + sensitive step-up
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ip inet;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: require active session + sensitive step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'sensitive') THEN RETURN false; END IF;
  IF p_user_id = auth.uid() THEN RETURN false; END IF;
  SELECT join_ip INTO v_ip FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  INSERT INTO public.room_bans (room_id, user_id) VALUES (p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;
  IF v_ip IS NOT NULL THEN
    INSERT INTO public.room_ip_bans (room_id, ip_address) VALUES (p_room_id, v_ip)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.kick_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kick_room_member(text, uuid) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G1-b: unban_room_ip — session + sensitive step-up
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.unban_room_ip(p_room_id text, p_ip_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: require active session + sensitive step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'sensitive') THEN RETURN false; END IF;
  DELETE FROM public.room_ip_bans WHERE room_id = p_room_id AND ip_hash = p_ip_hash;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.unban_room_ip(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unban_room_ip(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G1-b: distribute_key_packages — session + critical step-up
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.distribute_key_packages(
  p_room_id text, p_message text, p_key_version text,
  p_ephemeral_public_key text, p_packages jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_announcement_id uuid;
  v_pkg jsonb;
  v_recipient uuid;
  v_sig text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;
  -- G1: require active session + critical step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN NULL; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN NULL; END IF;
  INSERT INTO public.messages (room_id, sender_name, content, media_type, is_announcement, announcement_data)
  VALUES (p_room_id, 'System', p_message, 'text', true,
          jsonb_build_object('type', 'key_rotation', 'key_version', p_key_version))
  RETURNING id INTO v_announcement_id;
  FOR v_pkg IN SELECT * FROM jsonb_array_elements(p_packages) LOOP
    v_recipient := (v_pkg->>'recipient_user_id')::uuid;
    v_sig := v_pkg->>'distribution_signature';
    IF EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_recipient) THEN
      INSERT INTO public.key_packages (room_id, announcement_id, recipient_user_id, admin_user_id,
                                        ephemeral_public_key, encrypted_key, key_version, distribution_signature)
      VALUES (p_room_id, v_announcement_id, v_recipient, auth.uid(),
              p_ephemeral_public_key, v_pkg->>'encrypted_key', p_key_version, v_sig)
      ON CONFLICT (room_id, recipient_user_id, key_version) DO UPDATE
        SET ephemeral_public_key = EXCLUDED.ephemeral_public_key,
            encrypted_key = EXCLUDED.encrypted_key,
            distribution_signature = EXCLUDED.distribution_signature,
            imported_at = NULL,
            created_at = now();
    END IF;
  END LOOP;
  RETURN v_announcement_id;
END;
$$;
REVOKE ALL ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G1-b: rotate_message_content — session + sensitive step-up
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.rotate_message_content(p_room_id text, p_updates jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_count integer := 0;
  v_update jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN 0;
  END IF;
  -- G1: require active session + sensitive step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN 0; END IF;
  IF NOT public.has_step_up(p_room_id, 'sensitive') THEN RETURN 0; END IF;
  FOR v_update IN SELECT * FROM jsonb_array_elements(p_updates) LOOP
    UPDATE public.messages
      SET content = CASE WHEN v_update ? 'content' THEN v_update->>'content' ELSE content END,
          media_path = CASE WHEN v_update ? 'media_path' THEN v_update->>'media_path' ELSE media_path END
      WHERE id = (v_update->>'id')::uuid
        AND room_id = p_room_id;
    IF FOUND THEN v_count := v_count + 1; END IF;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.rotate_message_content(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_message_content(text, jsonb) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G1-b: confirm_recovery_codes_saved — session only (recovery code is the proof)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.confirm_recovery_codes_saved(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: require active session when the flag is ON. No step-up needed —
  -- providing a valid recovery code is itself proof of identity.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM public.polaris_recovery_codes
    WHERE room_id = p_room_id
      AND used_at IS NULL
      AND extensions.crypt(p_code, code_hash) = code_hash
  ) THEN
    UPDATE public.rooms SET recovery_codes_confirmed = true WHERE id = p_room_id;
    RETURN true;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_recovery_codes_saved(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_recovery_codes_saved(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G1-b: enable_room_totp — session only (initial setup, no step-up possible)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.enable_room_totp(p_room_id text, p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: require active session when the flag is ON. No step-up — this is
  -- the initial TOTP setup; there may be no existing TOTP to step up with.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  -- Verify the code before storing — confirms the admin has correctly
  -- added the secret to their authenticator app.
  IF NOT public.verify_totp_code(p_secret_hex, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = p_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.enable_room_totp(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enable_room_totp(text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G1-b: disable_room_totp — session + critical step-up
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.disable_room_totp(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  SELECT totp_secret INTO v_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_secret IS NULL THEN RETURN false; END IF;
  -- G1: require active session + critical step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN false; END IF;
  IF NOT public.verify_totp_code(v_secret, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.disable_room_totp(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disable_room_totp(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

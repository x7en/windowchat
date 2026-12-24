-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: admin_session_enforcement (Batch B1 + B2)
-- Purpose:   B1 — stop browsers writing polaris_admin_sessions directly.
--            B2 — sensitive functions require an active admin session
--            (and step-up for critical actions) when the flags are ON.
--
--            With all flags OFF, behavior is exactly as today.
--
-- Safe to run twice:  YES. All statements are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT has_table_privilege('authenticated', 'public.polaris_admin_sessions', 'INSERT');
--   -- Expected: true (browsers can write — this is the F3 problem)
--
-- After running:
--   SELECT has_table_privilege('authenticated', 'public.polaris_admin_sessions', 'INSERT');
--   -- Expected: false (only SECURITY DEFINER functions write)
--
-- How to undo:  GRANT SELECT, INSERT, UPDATE ON public.polaris_admin_sessions
--               TO authenticated; (restores old access)
--               Or: UPDATE polaris_security_flags SET enforce_step_up = false,
--                   enforce_admin_session = false;
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- B1: Stop browsers writing polaris_admin_sessions directly
-- ════════════════════════════════════════════════════════════════════════════
-- F3 finding: anyone signed in could INSERT their own row into
-- polaris_admin_sessions with step_up_at set to now, then check_step_up
-- would say yes. REVOKE write so only SECURITY DEFINER functions
-- (start/touch/end/record_step_up) can modify the table.

REVOKE ALL ON public.polaris_admin_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.polaris_admin_sessions TO authenticated;
GRANT ALL ON public.polaris_admin_sessions TO service_role;

-- Note: the SECURITY DEFINER functions (start_admin_session, touch_admin_session,
-- end_admin_session, record_step_up) run as the table owner and bypass RLS,
-- so they still work. Browsers can read their own sessions (SELECT with RLS
-- policy admin_sessions_self) but can no longer INSERT or UPDATE directly.

-- ════════════════════════════════════════════════════════════════════════════
-- B2: Helper — has_active_admin_session(p_room_id)
-- ════════════════════════════════════════════════════════════════════════════
-- Returns true if the current user has an active, unexpired, non-ended
-- admin session for the given room. When enforce_admin_session is OFF,
-- always returns true (no enforcement).

CREATE OR REPLACE FUNCTION public.has_active_admin_session(p_room_id text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row record;
  v_confirmed boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  -- When the flag is OFF, no enforcement.
  IF NOT public.security_flag('enforce_admin_session') THEN
    RETURN true;
  END IF;
  -- Find the most recent active session for this user + room.
  SELECT * INTO v_row FROM public.polaris_admin_sessions
    WHERE room_id = p_room_id AND user_id = auth.uid() AND ended_at IS NULL
    ORDER BY started_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Absolute expiry always applies.
  IF now() > v_row.expires_at THEN RETURN false; END IF;
  -- Idle timeout only if recovery codes confirmed.
  SELECT recovery_codes_confirmed INTO v_confirmed
    FROM public.rooms WHERE id = p_room_id;
  IF v_confirmed AND public.security_flag('enforce_idle_timeouts')
      AND now() - v_row.last_active_at > interval '20 minutes' THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.has_active_admin_session(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_active_admin_session(text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- B1: Helper — has_step_up(p_room_id, p_tier)
-- ════════════════════════════════════════════════════════════════════════════
-- Returns true if the current user's active session has a valid step-up
-- for the given tier. When enforce_step_up is OFF, always returns true.

CREATE OR REPLACE FUNCTION public.has_step_up(p_room_id text, p_tier text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row record;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  -- When the flag is OFF, no enforcement.
  IF NOT public.security_flag('enforce_step_up') THEN
    RETURN true;
  END IF;
  -- Must have an active session first.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  -- Find the active session.
  SELECT * INTO v_row FROM public.polaris_admin_sessions
    WHERE room_id = p_room_id AND user_id = auth.uid() AND ended_at IS NULL
    ORDER BY started_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_tier = 'sensitive' THEN
    RETURN v_row.step_up_at IS NOT NULL AND now() - v_row.step_up_at < interval '5 minutes';
  ELSIF p_tier = 'critical' THEN
    RETURN v_row.critical_step_up_at IS NOT NULL
      AND now() - v_row.critical_step_up_at < interval '5 minutes';
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.has_step_up(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_step_up(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- B2: Add admin-session enforcement to site_admin_delete_room
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.site_admin_delete_room(p_room_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT public.is_site_admin_user() THEN RETURN false; END IF;
  -- B2: require an active admin session when the flag is ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  -- Prevent deleting the POLARIS room through this path.
  IF EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND is_site_admin = true) THEN
    RETURN false;
  END IF;
  DELETE FROM public.room_members WHERE room_id = p_room_id;
  DELETE FROM public.messages WHERE room_id = p_room_id;
  DELETE FROM public.rooms WHERE id = p_room_id;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.site_admin_delete_room(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_delete_room(text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- B1+B2: Add step-up enforcement to change_room_password
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.change_room_password(p_room_id text, p_new_password text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- B1+B2: require active session + critical step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN false; END IF;
  UPDATE public.rooms SET password_hash = extensions.crypt(nullif(p_new_password, ''), extensions.gen_salt('bf', 10))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.change_room_password(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_room_password(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- B1+B2: Add step-up enforcement to set_recovery_phrase
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.set_recovery_phrase(p_room_id text, p_recovery_phrase text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN false; END IF;
  UPDATE public.rooms SET admin_recovery_hash = extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf', 10))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.set_recovery_phrase(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recovery_phrase(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- B1+B2: Add step-up enforcement to generate_recovery_codes
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.generate_recovery_codes(p_room_id text)
RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_codes text[] := '{}';
  v_code text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i integer;
  j integer;
BEGIN
  IF auth.uid() IS NULL THEN RETURN '{}'::text[]; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN '{}'::text[];
  END IF;
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN '{}'::text[]; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN '{}'::text[]; END IF;

  DELETE FROM public.polaris_recovery_codes WHERE room_id = p_room_id;
  FOR i IN 1..10 LOOP
    v_code := '';
    FOR j IN 1..8 LOOP
      v_code := v_code || substr(v_chars, floor(random() * length(v_chars))::integer + 1, 1);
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

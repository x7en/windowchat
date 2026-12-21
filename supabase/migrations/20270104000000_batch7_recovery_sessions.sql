-- Batch 7 part 2: H-4 recovery codes + O-2/O-3 admin sessions and step-up.
--
-- Owner decisions:
--   H-4: 10 one-time offline codes, shown once on screen, never emailed.
--        Codes work immediately. Recovery phrase path has a 24h delay.
--        Any recovery attempt sends an email alert (recorded in
--        polaris_recovery_alerts; the owner sets up email forwarding via
--        a Supabase Edge Function or pg_net webhook).
--        Owner can cancel a pending phrase recovery from a logged-in session.
--        User must type one code back to confirm codes are saved before
--        anything is switched on. Recovery phrase stays until then.
--   O-2:  Server-side admin session: 20 min idle, 8h absolute. Log Off
--         ends it on the server.
--   O-3:  3 tiers: routine (normal session), sensitive (Key B code from
--         last 5 min), critical (fresh code + typed confirmation).
--         Critical: disable authenticator, delete room, run cleanup,
--         regenerate recovery codes, change password/recovery phrase.
--   Constraint: session timeouts are NOT enforced until recovery codes
--         are generated AND confirmed saved.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: Recovery codes table (one-time, hashed with bcrypt cost 10)
-- ═══════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.polaris_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.polaris_recovery_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_codes_admin_select ON public.polaris_recovery_codes
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.admin_user_id = auth.uid())
  );
CREATE POLICY recovery_codes_admin_delete ON public.polaris_recovery_codes
  FOR DELETE TO authenticated USING (
    EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.admin_user_id = auth.uid())
  );
REVOKE ALL ON public.polaris_recovery_codes FROM PUBLIC, anon;
GRANT SELECT, DELETE ON public.polaris_recovery_codes TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: Recovery alerts table (any recovery attempt — code or phrase)
-- ═══════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.polaris_recovery_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('code', 'phrase')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'cancelled')),
  actor_ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completes_at timestamptz  -- 24h after created_at for phrase path; NULL for code
);
ALTER TABLE public.polaris_recovery_alerts ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_alerts_admin_select ON public.polaris_recovery_alerts
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.admin_user_id = auth.uid())
  );
REVOKE ALL ON public.polaris_recovery_alerts FROM PUBLIC, anon;
GRANT SELECT ON public.polaris_recovery_alerts TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: Flag on rooms — recovery codes confirmed saved
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS recovery_codes_confirmed boolean NOT NULL DEFAULT false;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: Admin sessions table (server-side timeout)
-- ═══════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.polaris_admin_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  step_up_at timestamptz,        -- when Key B was last verified (sensitive tier)
  critical_step_up_at timestamptz, -- when Key B was verified for critical tier
  expires_at timestamptz NOT NULL, -- started_at + 8h
  ended_at timestamptz             -- NULL = active; set by Log Off
);
ALTER TABLE public.polaris_admin_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_sessions_self ON public.polaris_admin_sessions
  FOR ALL TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.polaris_admin_sessions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.polaris_admin_sessions TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: generate_recovery_codes(p_room_id) — SECURITY DEFINER
-- Generates 10 random 8-character alphanumeric codes, stores bcrypt
-- hashes, returns the plaintext codes once. Caller must be room admin.
-- Old codes are deleted first. Sets recovery_codes_confirmed = false.
-- ═══════════════════════════════════════════════════════════════════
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
    RETURN '{}'::text[];  -- not authorized
  END IF;

  -- Delete old codes for this room.
  DELETE FROM public.polaris_recovery_codes WHERE room_id = p_room_id;

  -- Generate 10 codes.
  FOR i IN 1..10 LOOP
    v_code := '';
    FOR j IN 1..8 LOOP
      v_code := v_code || substr(v_chars, floor(random() * length(v_chars))::integer + 1, 1);
    END LOOP;
    v_codes := array_append(v_codes, v_code);
    INSERT INTO public.polaris_recovery_codes (room_id, code_hash)
      VALUES (p_room_id, extensions.crypt(v_code, extensions.gen_salt('bf', 10)));
  END LOOP;

  -- Reset confirmed flag — user must re-confirm.
  UPDATE public.rooms SET recovery_codes_confirmed = false WHERE id = p_room_id;

  RETURN v_codes;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_recovery_codes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_recovery_codes(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: confirm_recovery_codes_saved(p_room_id, p_code)
-- User types one code back to prove they saved them. If it matches an
-- unused code, sets recovery_codes_confirmed = true. Does NOT consume
-- the code (it is still available for recovery).
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.confirm_recovery_codes_saved(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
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

-- ═══════════════════════════════════════════════════════════════════
-- H-4: use_recovery_code(p_room_id, p_code)
-- Verifies a recovery code and marks it used. Works immediately (no
-- delay). Records an alert. Returns the room ID on success so the
-- caller can proceed with recovery.
-- SECURITY: This is the immediate recovery path. The 24h delay does
-- NOT apply here — only to the recovery phrase path.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.use_recovery_code(p_room_id text, p_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_match uuid;
BEGIN
  IF p_code IS NULL OR length(p_code) = 0 THEN RETURN NULL; END IF;

  SELECT id INTO v_match FROM public.polaris_recovery_codes
    WHERE room_id = p_room_id
      AND used_at IS NULL
      AND extensions.crypt(p_code, code_hash) = code_hash
    LIMIT 1;

  IF v_match IS NULL THEN RETURN NULL; END IF;

  -- Mark the code as used (one-time).
  UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_match;

  -- Record the alert.
  INSERT INTO public.polaris_recovery_alerts (room_id, method, status)
    VALUES (p_room_id, 'code', 'completed');

  RETURN p_room_id;
END;
$$;
REVOKE ALL ON FUNCTION public.use_recovery_code(text, text) FROM PUBLIC, anon;
-- NOTE: This function is callable without auth (recovery path).
-- It does not check auth.uid() — the caller may not be logged in.
GRANT EXECUTE ON FUNCTION public.use_recovery_code(text, text) TO authenticated, anon;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: start_phrase_recovery(p_room_id, p_phrase)
-- Verifies the recovery phrase. If it matches, creates a pending alert
-- with a 24h delay. The recovery completes only after the delay passes.
-- Returns the alert ID (for cancellation) or NULL on failure.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.start_phrase_recovery(p_room_id text, p_phrase text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_hash text;
  v_alert uuid;
BEGIN
  IF p_phrase IS NULL OR length(p_phrase) = 0 THEN RETURN NULL; END IF;

  SELECT admin_recovery_hash INTO v_hash FROM public.rooms WHERE id = p_room_id;
  IF v_hash IS NULL THEN RETURN NULL; END IF;
  IF extensions.crypt(p_phrase, v_hash) IS DISTINCT FROM v_hash THEN RETURN NULL; END IF;

  -- Create a pending alert with 24h delay.
  INSERT INTO public.polaris_recovery_alerts (room_id, method, status, completes_at)
    VALUES (p_room_id, 'phrase', 'pending', now() + interval '24 hours')
    RETURNING id INTO v_alert;

  RETURN v_alert;
END;
$$;
REVOKE ALL ON FUNCTION public.start_phrase_recovery(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_phrase_recovery(text, text) TO authenticated, anon;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: cancel_recovery(p_alert_id)
-- Cancels a pending recovery attempt. Only the room admin can do this.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.cancel_recovery(p_alert_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.polaris_recovery_alerts a
    JOIN public.rooms r ON r.id = a.room_id
    WHERE a.id = p_alert_id AND r.admin_user_id = auth.uid() AND a.status = 'pending'
  ) THEN RETURN false; END IF;

  UPDATE public.polaris_recovery_alerts SET status = 'cancelled' WHERE id = p_alert_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_recovery(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_recovery(uuid) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: list_recovery_alerts(p_room_id)
-- Returns pending and recent recovery alerts so the admin can see and
-- cancel them. Only the room admin can call this.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.list_recovery_alerts(p_room_id text)
RETURNS TABLE(id uuid, method text, status text, created_at timestamptz, completes_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT id, method, status, created_at, completes_at
    FROM public.polaris_recovery_alerts
    WHERE room_id = p_room_id
      AND (status = 'pending' OR created_at > now() - interval '7 days')
    ORDER BY created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.list_recovery_alerts(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_recovery_alerts(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: start_admin_session(p_room_id)
-- Creates a new admin session with an 8h absolute expiry. Returns the
-- session UUID. Idle timeout (20 min) is checked by touch_admin_session.
-- Only the room admin can start a session.
-- NOTE: Timeouts are NOT enforced until recovery_codes_confirmed = true.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.start_admin_session(p_room_id text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;
  -- End any previous active session for this user+room.
  UPDATE public.polaris_admin_sessions SET ended_at = now()
    WHERE room_id = p_room_id AND user_id = auth.uid() AND ended_at IS NULL;

  INSERT INTO public.polaris_admin_sessions (room_id, user_id, expires_at)
    VALUES (p_room_id, auth.uid(), now() + interval '8 hours')
    RETURNING id INTO v_session;
  RETURN v_session;
END;
$$;
REVOKE ALL ON FUNCTION public.start_admin_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_admin_session(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: touch_admin_session(p_session_id)
-- Updates last_active_at and checks timeouts. Returns 'active',
-- 'expired_idle', 'expired_absolute', or 'ended'.
-- Idle timeout is 20 min. Only enforced if recovery_codes_confirmed.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.touch_admin_session(p_session_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row record;
  v_confirmed boolean;
BEGIN
  SELECT * INTO v_row FROM public.polaris_admin_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RETURN 'ended'; END IF;
  IF v_row.ended_at IS NOT NULL THEN RETURN 'ended'; END IF;
  IF v_row.user_id != auth.uid() THEN RETURN 'ended'; END IF;

  -- Absolute expiry always applies.
  IF now() > v_row.expires_at THEN
    UPDATE public.polaris_admin_sessions SET ended_at = now() WHERE id = p_session_id;
    RETURN 'expired_absolute';
  END IF;

  -- Idle timeout only if recovery codes confirmed.
  SELECT recovery_codes_confirmed INTO v_confirmed FROM public.rooms WHERE id = v_row.room_id;
  IF v_confirmed AND now() - v_row.last_active_at > interval '20 minutes' THEN
    UPDATE public.polaris_admin_sessions SET ended_at = now() WHERE id = p_session_id;
    RETURN 'expired_idle';
  END IF;

  UPDATE public.polaris_admin_sessions SET last_active_at = now() WHERE id = p_session_id;
  RETURN 'active';
END;
$$;
REVOKE ALL ON FUNCTION public.touch_admin_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_admin_session(uuid) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: end_admin_session(p_session_id)
-- Ends the session (Log Off). Only the session owner can end it.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.end_admin_session(p_session_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  UPDATE public.polaris_admin_sessions
    SET ended_at = now()
    WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.end_admin_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_admin_session(uuid) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-3: record_step_up(p_session_id, p_tier)
-- Records that Key B was verified for this session. 'sensitive' sets
-- step_up_at; 'critical' sets critical_step_up_at. Both require a
-- valid TOTP code, verified by the caller before calling this.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.record_step_up(p_session_id uuid, p_tier text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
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
REVOKE ALL ON FUNCTION public.record_step_up(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_step_up(uuid, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-3: check_step_up(p_session_id, p_tier)
-- Returns true if the step-up for the given tier is still valid
-- (within last 5 minutes). Returns false if expired or no session.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.check_step_up(p_session_id uuid, p_tier text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row record;
BEGIN
  SELECT * INTO v_row FROM public.polaris_admin_sessions WHERE id = p_session_id;
  IF NOT FOUND OR v_row.ended_at IS NOT NULL OR v_row.user_id != auth.uid() THEN
    RETURN false;
  END IF;
  IF p_tier = 'sensitive' THEN
    RETURN v_row.step_up_at IS NOT NULL AND now() - v_row.step_up_at < interval '5 minutes';
  ELSIF p_tier = 'critical' THEN
    RETURN v_row.critical_step_up_at IS NOT NULL AND now() - v_row.critical_step_up_at < interval '5 minutes';
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.check_step_up(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_step_up(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

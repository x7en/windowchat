-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: IP rules safety net (Batch H16)
-- Purpose:   If Supabase's proxy puts its own address where get_client_ip()
--            looks, everyone ends up with the same hash. One kick would ban
--            the whole room for 7 days and the whole site would be limited
--            to 15 joins per 10 minutes.
--
--            This adds a safety net: if more than 5 different accounts share
--            one hash within 10 minutes, skip the IP rate limit and the IP
--            ban check. Fail closed to "no IP rule", never to "everyone is
--            one person".
--
-- Safe to run twice:  YES (CREATE OR REPLACE is idempotent).
-- Touches data:       NO.
-- Affects live DB:    only when the owner runs it (after the usual backup).
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- H16: check_ip_collision — returns true if too many accounts share one hash
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.check_ip_collision(p_ip_hash text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_distinct_accounts integer;
BEGIN
  IF p_ip_hash IS NULL THEN RETURN false; END IF;
  -- If 5+ different accounts share the same hash in 10 minutes,
  -- the proxy is probably leaking its own address. Skip IP rules.
  SELECT count(DISTINCT user_id) INTO v_distinct_accounts
    FROM public.member_ip_hashes
    WHERE ip_hash = p_ip_hash
      AND updated_at > now() - interval '10 minutes';
  RETURN v_distinct_accounts >= 5;
END;
$$;
REVOKE ALL ON FUNCTION public.check_ip_collision(text) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H16: check_ip_rate_limit — skip if hash is shared by too many accounts
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.check_ip_rate_limit(
  p_action text, p_max integer DEFAULT 10, p_window_minutes integer DEFAULT 10
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ip inet;
  v_hash text;
BEGIN
  v_ip := public.get_client_ip();
  IF v_ip IS NULL THEN RETURN true; END IF;  -- no IP → no limit
  v_hash := public.hash_ip(v_ip);

  -- H16: Safety net — if too many accounts share this hash, skip the limit.
  -- The proxy is probably leaking its own address, so the limit would
  -- lock out the whole site. Fail closed to "no IP rule".
  IF public.check_ip_collision(v_hash) THEN
    RETURN true;  -- allow (no IP rate limit)
  END IF;

  IF (SELECT count(*) FROM public.ip_rate_limits
      WHERE ip_hash = v_hash AND action = p_action
      AND attempted_at > now() - (p_window_minutes || ' minutes')::interval) >= p_max THEN
    RETURN false;
  END IF;
  INSERT INTO public.ip_rate_limits (ip_hash, action) VALUES (v_hash, p_action);
  -- Clean up old rows (keep only the last 15 minutes for any action).
  DELETE FROM public.ip_rate_limits WHERE attempted_at < now() - interval '15 minutes';
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.check_ip_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ════════════════════════════════════════════════════════════════════════════
-- H16: join_room — skip IP ban check if hash is shared by too many accounts
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
  v_identity_totp text;
  v_actual_id text;
  v_suffix text;
  v_ip inet;
  v_ip_hash text;
  v_code_id text;
  v_ip_collision boolean := false;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;
  v_ip := public.get_client_ip();
  IF v_ip IS NOT NULL THEN
    v_ip_hash := public.hash_ip(v_ip);
    -- H16: If too many accounts share this hash, skip IP rules entirely.
    v_ip_collision := public.check_ip_collision(v_ip_hash);
    IF NOT v_ip_collision THEN
      -- M-10: IP-based rate limit (15 join attempts / 10 min per IP)
      IF NOT public.check_ip_rate_limit('join_room', 15, 10) THEN
        RETURN NULL;
      END IF;
    END IF;
  END IF;

  -- Try room_code first (room_code is the user-facing Room ID).
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NULL THEN
    v_suffix := substring(v_input from '[0-9]{5}$');
    IF v_suffix IS NOT NULL AND v_input ~ '-[0-9]{5}$' THEN
      v_code_id := public.resolve_room_by_code(substring(v_input from '^(.+)-[0-9]{5}$'));
    ELSE
      v_suffix := NULL;
    END IF;
  END IF;

  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    IF v_identity_totp IS NOT NULL AND v_suffix IS NULL THEN
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
  ELSE
    v_suffix := NULL;
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_input;
    IF FOUND THEN
      v_actual_id := v_input;
      IF v_identity_totp IS NOT NULL THEN
        IF (SELECT count(*) FROM public.auth_attempts
            WHERE room_id = v_actual_id AND user_id = auth.uid()
            AND attempted_at > now() - interval '10 minutes') >= 10 THEN
          RETURN NULL;
        END IF;
        INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
    ELSE
      v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
      IF v_actual_id IS NULL THEN
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
      v_suffix := substring(v_input from '[0-9]{5}$');
      SELECT password_hash, totp_secret, identity_totp_secret
        INTO v_hash, v_totp, v_identity_totp
        FROM public.rooms WHERE id = v_actual_id;
      IF NOT FOUND THEN
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
      IF v_identity_totp IS NULL THEN
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
    END IF;
  END IF;

  -- Per-caller rate limit
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- Banned users cannot rejoin (by user_id)
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_actual_id AND user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;

  -- C1: Banned IP hashes cannot rejoin (hashes expire after 7 days)
  -- H16: Skip this check if too many accounts share the hash (collision).
  IF v_ip_hash IS NOT NULL AND NOT v_ip_collision AND EXISTS (
    SELECT 1 FROM public.room_ip_bans
    WHERE room_id = v_actual_id AND ip_hash = v_ip_hash
    AND expires_at > now()
  ) THEN
    RETURN NULL;
  END IF;

  -- KEY A: Verify identity suffix (TOTP)
  IF v_suffix IS NOT NULL AND v_identity_totp IS NOT NULL THEN
    IF NOT public.verify_identity_totp(v_identity_totp, v_suffix) THEN
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  END IF;

  -- Static password check
  IF v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- KEY B: Password TOTP check
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- C1: Record IP hash (for potential future ban) — no join_ip column.
  IF v_ip_hash IS NOT NULL THEN
    INSERT INTO public.member_ip_hashes (room_id, user_id, ip_hash)
    VALUES (v_actual_id, auth.uid(), v_ip_hash)
    ON CONFLICT (room_id, user_id) DO UPDATE SET ip_hash = EXCLUDED.ip_hash, updated_at = now();
  END IF;

  -- Add membership.
  INSERT INTO public.room_members (room_id, user_id)
  VALUES (v_actual_id, auth.uid())
  ON CONFLICT (room_id, user_id) DO NOTHING;
  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.join_room(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room(text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H16: kick_room_member — skip IP ban if hash is shared by too many accounts
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_ip_hash text;
  v_ip_collision boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: active admin session + sensitive step-up when the switches are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'sensitive') THEN RETURN false; END IF;
  IF p_user_id = auth.uid() THEN RETURN false; END IF;

  -- C1: we only ever store a salted hash of the network address, never the address.
  SELECT m.ip_hash INTO v_ip_hash
    FROM public.member_ip_hashes m
    WHERE m.room_id = p_room_id AND m.user_id = p_user_id;

  -- H16: Check collision BEFORE deleting the member's hash row (otherwise
  -- the count drops below the threshold and the safety net misses).
  IF v_ip_hash IS NOT NULL THEN
    v_ip_collision := public.check_ip_collision(v_ip_hash);
  END IF;

  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  DELETE FROM public.member_ip_hashes WHERE room_id = p_room_id AND user_id = p_user_id;
  INSERT INTO public.room_bans (room_id, user_id) VALUES (p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;

  -- H16: Only write an IP ban if the hash is NOT shared by too many accounts.
  -- If it is shared, the proxy is leaking its own address — banning it would
  -- lock out the whole room.
  IF v_ip_hash IS NOT NULL AND NOT v_ip_collision THEN
    INSERT INTO public.room_ip_bans (room_id, ip_hash, banned_at, expires_at)
    VALUES (p_room_id, v_ip_hash, now(), now() + interval '7 days')
    ON CONFLICT (room_id, ip_hash) DO UPDATE
      SET banned_at = now(), expires_at = now() + interval '7 days';
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.kick_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kick_room_member(text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

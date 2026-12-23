-- Room Code IS the Room ID.
-- The room_code (random 8-char string like PB2BAKYQ) is the user-facing
-- Room ID shown in invites and used to join. The slugified name (e.g.
-- "hihihi") remains the internal primary key but is no longer shown to
-- users as the "Room ID".
--
-- This migration updates join_room, reclaim_admin, room_has_totp, and
-- room_has_identity_totp to resolve room_code → internal id before
-- proceeding. Backward compatible: if the input doesn't match a
-- room_code, it falls back to the existing id-based slug lookup.

-- ── Helper: resolve a room_code to the internal room id ───────────
CREATE OR REPLACE FUNCTION public.resolve_room_by_code(p_code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT id FROM public.rooms WHERE room_code = upper(trim(p_code)) LIMIT 1
$$;
GRANT EXECUTE ON FUNCTION public.resolve_room_by_code(text) TO anon, authenticated;

-- ── join_room: try room_code first, then fall back to id ──────────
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
  v_code_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;
  v_ip := public.get_client_ip();

  -- M-10: IP-based rate limit (15 join attempts / 10 min per IP)
  IF v_ip IS NOT NULL AND NOT public.check_ip_rate_limit('join_room', 15, 10) THEN
    RETURN NULL;
  END IF;

  -- NEW: Try room_code first (room_code is the user-facing Room ID).
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    -- Joining by room_code bypasses identity TOTP suffix requirement
    -- (the room_code itself is the secret shared in the invite).
    v_suffix := NULL;
  ELSE
    -- Fall back to existing id-based resolution (backward compat).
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

  -- Item 33: Banned IPs cannot rejoin
  IF v_ip IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.room_ip_bans WHERE room_id = v_actual_id AND ip_address = v_ip
  ) THEN
    RETURN NULL;
  END IF;

  -- KEY A: Verify identity suffix (TOTP) — only for id-based joins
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

  -- Record join IP and add membership
  INSERT INTO public.room_members (room_id, user_id, join_ip)
  VALUES (v_actual_id, auth.uid(), v_ip)
  ON CONFLICT (room_id, user_id) DO UPDATE SET join_ip = EXCLUDED.join_ip;
  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.join_room(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room(text, text, text) TO authenticated;

-- ── reclaim_admin: try room_code first, then fall back to id ──────
CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
  v_code_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- NEW: Try room_code first.
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
    SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
      FROM public.rooms WHERE id = v_actual_id FOR UPDATE;
  ELSE
    -- Fall back to existing id-based resolution.
    SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
      FROM public.rooms WHERE id = v_input FOR UPDATE;

    IF FOUND THEN
      v_actual_id := v_input;
    ELSE
      v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
      IF v_actual_id IS NULL THEN
        RETURN NULL;
      END IF;
      SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
        FROM public.rooms WHERE id = v_actual_id FOR UPDATE;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;
    END IF;
  END IF;

  -- Rate limit
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check — NO TOTP CHECK (recovery is the safety valve).
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
  DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.reclaim_admin(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclaim_admin(text, text, text) TO authenticated;

-- ── room_has_totp: also check by room_code ────────────────────────
CREATE OR REPLACE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Match by room_code (user-facing Room ID)
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE room_code = upper(trim(p_room_id))),
    -- Exact match by internal id
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has a 5-digit suffix — check the base
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')
     AND identity_totp_secret IS NOT NULL),
    false
  );
$$;

-- ── room_has_identity_totp: also check by room_code ───────────────
CREATE OR REPLACE FUNCTION public.room_has_identity_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Match by room_code (user-facing Room ID)
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE room_code = upper(trim(p_room_id))),
    -- Exact match (base name without suffix)
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has a 5-digit suffix — check the base
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')),
    false
  );
$$;

-- L-8: Prevent timing-based room enumeration in join_room.
--
-- When a room does not exist, join_room returns NULL immediately without
-- running a bcrypt comparison. When the room does exist, it runs
-- extensions.crypt(p_password, v_hash) which is deliberately slow. An
-- attacker can measure response time to learn which room names exist.
--
-- Fix: always run a bcrypt comparison (against a dummy hash) before
-- returning NULL for a non-existent room, so the timing is similar
-- regardless of whether the room exists.

BEGIN;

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
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- ── Resolve the actual room ID ──────────────────────────────────
  -- Try exact match first (backward compatible with regular rooms).
  SELECT password_hash, totp_secret, identity_totp_secret
    INTO v_hash, v_totp, v_identity_totp
    FROM public.rooms WHERE id = v_input;

  IF FOUND THEN
    v_actual_id := v_input;
    -- If the room has identity TOTP, the input must include a valid
    -- suffix. Since we matched exactly (no suffix), reject.
    IF v_identity_totp IS NOT NULL THEN
      IF (SELECT count(*) FROM public.auth_attempts
          WHERE room_id = v_actual_id AND user_id = auth.uid()
          AND attempted_at > now() - interval '10 minutes') >= 10 THEN
        RETURN NULL;
      END IF;
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
  ELSE
    -- Try splitting on a trailing suffix (identity-TOTP rooms).
    v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
    IF v_actual_id IS NULL THEN
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
    v_suffix := substring(v_input from '[0-9]{5}$');
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    IF NOT FOUND THEN
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
    -- The base room must have identity TOTP for the suffix to be valid.
    IF v_identity_totp IS NULL THEN
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
  END IF;

  -- ── Rate limit: per-caller, per-room, 10 failures / 10 minutes ──
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- ── Banned users cannot rejoin ──────────────────────────────────
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_actual_id AND user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;

  -- ── KEY A: Verify identity suffix (TOTP, independent) ───────────
  IF v_identity_totp IS NOT NULL AND v_suffix IS NOT NULL THEN
    IF NOT public.verify_identity_totp(v_identity_totp, v_suffix) THEN
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  END IF;

  -- ── Static password check ───────────────────────────────────────
  IF v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- ── KEY B: Password TOTP check (independent) ────────────────────
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

REVOKE ALL ON FUNCTION public.join_room(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room(text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

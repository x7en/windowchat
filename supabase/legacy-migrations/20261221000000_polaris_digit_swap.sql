-- POLARIS digit swap: identity TOTP → 5 digits, password TOTP → 8 digits.
--
-- PR #49 implemented identity TOTP with 8 digits and password TOTP with 6
-- digits. The user's final specification is the reverse:
--
--   Key A (Dynamic Room Identity): 5-digit suffix  (e.g. polaris-72943)
--   Key B (Dynamic Password):      8-digit OTP     (e.g. 91740582)
--
-- Both mechanisms remain completely independent:
--   - identity_totp_secret (Key A) — separate column, separate verify function
--   - totp_secret          (Key B) — separate column, separate verify function
--   - Neither secret is derived from the other.
--   - Both are independently enrolled, enabled, disabled, and verified.
--   - Both are required for successful authentication.
--   - The encryption key is separate from both.
--
-- This migration only changes the digit modulus and the suffix-parsing regex.
-- No secrets are rotated, no data is lost.

BEGIN;

-- ── 1. verify_totp_code (Key B / password) → 8 digits ─────────────
-- Was: % 1000000, lpad 6. Now: % 100000000, lpad 8.
CREATE OR REPLACE FUNCTION public.verify_totp_code(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;

  -- Sanitize the code: strip non-digits, pad to 8.
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 8, '0');
  IF length(v_code) != 8 THEN RETURN false; END IF;

  v_key := decode(p_secret_hex, 'hex');

  -- Check current time step and ±1 for clock drift.
  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000000)::text, 8, '0');
    IF v_otp = v_code THEN RETURN true; END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ── 2. verify_identity_totp (Key A / room identity) → 5 digits ────
-- Was: % 100000000, lpad 8. Now: % 100000, lpad 5.
CREATE OR REPLACE FUNCTION public.verify_identity_totp(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;

  -- Sanitize: strip non-digits, pad to 5.
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 5, '0');
  IF length(v_code) != 5 THEN RETURN false; END IF;

  v_key := decode(p_secret_hex, 'hex');

  -- Check current time step and ±1 for clock drift.
  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000)::text, 5, '0');
    IF v_otp = v_code THEN RETURN true; END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ── 3. room_has_identity_totp → parse 5-digit suffix ──────────────
CREATE OR REPLACE FUNCTION public.room_has_identity_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match (base name without suffix)
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has a 5-digit suffix — check the base
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')),
    false
  );
$$;

-- ── 4. room_has_totp (password) → parse 5-digit suffix for base lookup ─
CREATE OR REPLACE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has a 5-digit suffix — check the base (only if the base
    -- also has identity_totp_secret, confirming this is a dynamic room)
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')
     AND identity_totp_secret IS NOT NULL),
    false
  );
$$;

-- ── 5. join_room → parse 5-digit suffix ────────────────────────────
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
    -- 5-digit suffix. Since we matched exactly (no suffix), reject.
    IF v_identity_totp IS NOT NULL THEN
      IF (SELECT count(*) FROM public.auth_attempts
          WHERE room_id = v_actual_id AND user_id = auth.uid()
          AND attempted_at > now() - interval '10 minutes') >= 10 THEN
        RETURN NULL;
      END IF;
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  ELSE
    -- Try splitting on a trailing 5-digit suffix (identity-TOTP rooms).
    v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
    IF v_actual_id IS NULL THEN
      RETURN NULL;
    END IF;
    v_suffix := substring(v_input from '[0-9]{5}$');
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    -- The base room must have identity TOTP for the suffix to be valid.
    IF v_identity_totp IS NULL THEN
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

  -- ── KEY A: Verify identity suffix (5-digit TOTP, independent) ───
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

  -- ── KEY B: Password TOTP check (8-digit, independent) ───────────
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

-- ── 6. reclaim_admin → strip 5-digit suffix (recovery bypasses TOTP) ─
CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- Try exact match first, then strip a 5-digit suffix (the admin may
  -- enter either "polaris" or "polaris-72943" for recovery).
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

  -- Rate limit
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check — NO TOTP CHECK (recovery is the safety valve
  -- for BOTH Key A and Key B). This prevents permanent lockout.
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

NOTIFY pgrst, 'reload schema';
COMMIT;

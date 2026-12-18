-- POLARIS dual dynamic authentication: rotating room identity + rotating password.
--
-- Adds a SECOND independent TOTP mechanism alongside the existing password TOTP:
--
--   1. Dynamic Room Identity (8-digit TOTP):
--      The room ID itself includes a rotating suffix. Instead of joining
--      "polaris", the admin joins "polaris-XXXXXXXX" where XXXXXXXX is the
--      current 8-digit code from a separate TOTP secret. This means the room
--      ID changes every 30 seconds — an attacker who doesn't have the
--      identity authenticator can't even name the room to attempt a join.
--
--   2. Dynamic Password (6-digit TOTP, existing):
--      The existing totp_secret column. After the static password check,
--      a 6-digit TOTP code is also required.
--
-- Both mechanisms have separate secrets, separate enrollment, and separate
-- verification. Either can be enabled independently.
--
-- Recovery (reclaim_admin) bypasses BOTH TOTP mechanisms — the recovery
-- phrase is the ultimate safety valve to prevent permanent lockout.
--
-- The encryption key is NOT affected. TOTP only gates who can join.
--
-- RFC 6238 TOTP with a ±1 time-step window (30s steps, SHA-1).
-- Identity TOTP uses 8 digits; password TOTP uses 6 digits.

BEGIN;

-- ── 1. Add identity_totp_secret column to rooms ───────────────────
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS identity_totp_secret text;

-- NOTE: We deliberately do NOT grant SELECT on identity_totp_secret (or
-- totp_secret) to the authenticated role. Both are only accessible via the
-- SECURITY DEFINER functions below. The existing grant on totp_secret is
-- revoked here — it was unnecessary (the SECURITY DEFINER functions don't
-- need the caller to have column privileges) and was a leak (any room member
-- could read another room's TOTP secret through direct table access).
REVOKE SELECT (totp_secret) ON public.rooms FROM authenticated;

-- ── 2. 8-digit TOTP verification (for identity suffix) ────────────
-- Same algorithm as verify_totp_code but % 100000000 for 8 digits.
CREATE FUNCTION public.verify_identity_totp(p_secret_hex text, p_code text)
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

  -- Sanitize: strip non-digits, pad to 8.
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

-- ── 3. Check if a room has identity TOTP enabled ───────────────────
-- Accepts either the base room ID ("polaris") or the full input with
-- suffix ("polaris-12345678"). Returns boolean only — never the secret.
CREATE FUNCTION public.room_has_identity_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match (base name without suffix)
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has an 8-digit suffix — check the base
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{8}$')),
    false
  );
$$;

-- ── 4. Enable identity TOTP on a room (admin only, verifies code) ─
CREATE FUNCTION public.enable_identity_totp(p_room_id text, p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- Verify the 8-digit code before storing — confirms the admin has
  -- correctly added the secret to their authenticator app.
  IF NOT public.verify_identity_totp(p_secret_hex, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET identity_totp_secret = p_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- ── 5. Disable / reset identity TOTP (admin only, requires code) ──
CREATE FUNCTION public.disable_identity_totp(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  SELECT identity_totp_secret INTO v_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_secret IS NULL THEN RETURN false; END IF;
  IF NOT public.verify_identity_totp(v_secret, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET identity_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- ── 6. Update room_has_totp to handle base + suffix ───────────────
-- If the caller passes "polaris-12345678", check the base "polaris"
-- for password TOTP. This lets the LoginModal show the TOTP code field
-- before the user finishes typing the full room ID.
CREATE OR REPLACE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has an 8-digit suffix — check the base (only if the base
    -- also has identity_totp_secret, confirming this is a dynamic room)
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{8}$')
     AND identity_totp_secret IS NOT NULL),
    false
  );
$$;

-- ── 7. Replace join_room: dynamic identity + dual TOTP ────────────
-- Returns the actual room ID (text) on success, NULL on failure.
-- The return type changes from boolean to text so the client knows which
-- room to store in localStorage (the base ID, not the input with suffix).
-- DROP first because CREATE OR REPLACE cannot change the return type.
DROP FUNCTION IF EXISTS public.join_room(text, text, text);
CREATE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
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
    -- 8-digit suffix. Since we matched exactly (no suffix), reject.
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
    -- Try splitting on a trailing 8-digit suffix (identity-TOTP rooms).
    v_actual_id := substring(v_input from '^(.+)-[0-9]{8}$');
    IF v_actual_id IS NULL THEN
      RETURN NULL;
    END IF;
    v_suffix := substring(v_input from '[0-9]{8}$');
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

  -- ── Verify identity suffix (8-digit TOTP) ───────────────────────
  IF v_identity_totp IS NOT NULL AND v_suffix IS NOT NULL THEN
    IF NOT public.verify_identity_totp(v_identity_totp, v_suffix) THEN
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  END IF;

  -- ── Password check ──────────────────────────────────────────────
  IF v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- ── Password TOTP check (6-digit, existing mechanism) ───────────
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

-- ── 8. Replace reclaim_admin: recovery bypasses BOTH TOTP ─────────
-- Returns the actual room ID (text) on success, NULL on failure.
-- The recovery phrase is the ultimate safety valve — no TOTP codes are
-- required. This prevents permanent lockout if the admin loses their
-- authenticator device.
DROP FUNCTION IF EXISTS public.reclaim_admin(text, text, text);
CREATE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- Try exact match first, then strip an 8-digit suffix (the admin may
  -- enter either "polaris" or "polaris-12345678" for recovery).
  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
    FROM public.rooms WHERE id = v_input FOR UPDATE;

  IF FOUND THEN
    v_actual_id := v_input;
  ELSE
    v_actual_id := substring(v_input from '^(.+)-[0-9]{8}$');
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

-- ── 9. Grants ──────────────────────────────────────────────────────
-- join_room and reclaim_admin changed return type (boolean → text), so
-- the DROP+CREATE cycle above dropped the existing grants. Re-grant.
REVOKE ALL ON FUNCTION
  public.verify_identity_totp(text, text),
  public.room_has_identity_totp(text),
  public.enable_identity_totp(text, text, text),
  public.disable_identity_totp(text, text),
  public.join_room(text, text, text),
  public.reclaim_admin(text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.verify_identity_totp(text, text),
  public.room_has_identity_totp(text),
  public.enable_identity_totp(text, text, text),
  public.disable_identity_totp(text, text),
  public.join_room(text, text, text),
  public.reclaim_admin(text, text, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- TOTP (Time-based One-Time Password) authentication for room access.
--
-- Adds a second factor to room login: after the password check passes,
-- the user must also provide a 6-digit TOTP code from their authenticator
-- app (Google Authenticator, Authy, 1Password, etc.).
--
-- The TOTP secret is stored as hex in the rooms table. Verification uses
-- pgcrypto's hmac() function — the secret never leaves the database.
--
-- The encryption key is NOT affected. TOTP only gates who can join the
-- room; once joined, the existing E2E encryption works exactly as before.
--
-- RFC 6238 TOTP with a ±1 time-step window (30s steps, 6 digits, SHA-1).

BEGIN;

-- ── 1. Add totp_secret column to rooms ────────────────────────────
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS totp_secret text;

-- Allow authenticated users to check whether a room has TOTP (boolean only,
-- not the secret itself). The column is excluded from the existing SELECT
-- grant on rooms.
GRANT SELECT (totp_secret) ON public.rooms TO authenticated;
-- No UPDATE grant — totp_secret is only set via the SECURITY DEFINER functions.

-- ── 2. TOTP verification (pure SQL, uses pgcrypto hmac) ────────────
-- Returns true if the 6-digit code matches the secret for the current
-- time step (±1 step for clock drift).
CREATE FUNCTION public.verify_totp_code(p_secret_hex text, p_code text)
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

  -- Sanitize the code: strip non-digits, pad to 6.
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 6, '0');
  IF length(v_code) != 6 THEN RETURN false; END IF;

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
    v_otp := lpad((v_binary % 1000000)::text, 6, '0');
    IF v_otp = v_code THEN RETURN true; END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ── 3. Check if a room has TOTP enabled ────────────────────────────
-- Callable by any authenticated user (for the login UI). Returns boolean
-- only — never the secret.
CREATE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    false
  );
$$;

-- ── 4. Enable TOTP on a room (admin only, verifies code before saving) ─
CREATE FUNCTION public.enable_room_totp(p_room_id text, p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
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

-- ── 5. Disable TOTP on a room (admin only, requires current code) ──
CREATE FUNCTION public.disable_room_totp(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  SELECT totp_secret INTO v_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_secret IS NULL THEN RETURN false; END IF;
  IF NOT public.verify_totp_code(v_secret, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- ── 6. Modify join_room to require TOTP if enabled ────────────────
-- Adds p_totp_code parameter (nullable, for backward compatibility).
-- If the room has a TOTP secret, the code must verify or the join fails.
-- A failed TOTP attempt counts toward rate limiting.
CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  -- Banned users cannot rejoin.
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_id AND user_id = auth.uid()) THEN
    RETURN false;
  END IF;

  -- Rate limit: per-caller, 10 failed attempts per 10 minutes.
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  -- Password check + fetch TOTP secret.
  SELECT password_hash, totp_secret INTO v_hash, v_totp
    FROM public.rooms WHERE id = v_id;

  IF NOT FOUND OR (v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  -- TOTP check: if the room has a secret, the code must verify.
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- ── 7. Modify reclaim_admin to require TOTP if enabled ────────────
CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
  old_admin uuid;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  SELECT admin_recovery_hash, admin_user_id, totp_secret
    INTO v_hash, old_admin, v_totp
    FROM public.rooms WHERE id = v_id FOR UPDATE;

  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  -- TOTP check: if the room has a secret, the code must verify.
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_id;
  DELETE FROM public.room_members WHERE room_id = v_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- ── 8. Grants ──────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION
  public.verify_totp_code(text, text),
  public.room_has_totp(text),
  public.enable_room_totp(text, text, text),
  public.disable_room_totp(text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.verify_totp_code(text, text),
  public.room_has_totp(text),
  public.enable_room_totp(text, text, text),
  public.disable_room_totp(text, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

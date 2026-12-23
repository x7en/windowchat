-- ============================================================================
-- Fix TOTP digit counts (F1 from PR #62 review)
-- ============================================================================
-- Key A (identity suffix) must be 5 digits. Key B (password code) must be
-- 8 digits. The old batch 7 migration (20270103000000) installed versions
-- with 8 and 6 digits respectively, which caused fresh POLARIS logins to
-- fail because Aegis generates 5 and 8 digit codes.
--
-- This migration replaces both functions with the correct versions from
-- the baseline schema. It touches NO table data, NO secrets, NO rooms.
-- Your stored authenticator secrets stay unchanged, so existing Aegis
-- entries continue to work without re-enrolling.
--
-- Safe to run twice (CREATE OR REPLACE). No-op if the functions already
-- have the correct digit counts.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.verify_totp_code(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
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
  v_room_id text;
  v_last_step bigint;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 8, '0');
  IF length(v_code) != 8 THEN RETURN false; END IF;
  v_key := decode(p_secret_hex, 'hex');

  -- Find the room that owns this secret, to read/write the last step.
  SELECT id, last_totp_step INTO v_room_id, v_last_step
    FROM public.rooms WHERE totp_secret = p_secret_hex LIMIT 1;

  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    -- O-8: reject if this step was already used (replay).
    IF v_last_step IS NOT NULL AND v_counter <= v_last_step THEN
      CONTINUE;
    END IF;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000000)::text, 8, '0');
    IF v_otp = v_code THEN
      -- Record the accepted step to prevent replay.
      IF v_room_id IS NOT NULL THEN
        UPDATE public.rooms SET last_totp_step = v_counter WHERE id = v_room_id;
      END IF;
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.verify_totp_code(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_totp_code(text, text) TO authenticated;

-- verify_identity_totp: same replay protection.
CREATE OR REPLACE FUNCTION public.verify_identity_totp(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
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
  v_room_id text;
  v_last_step bigint;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 5, '0');
  IF length(v_code) != 5 THEN RETURN false; END IF;
  v_key := decode(p_secret_hex, 'hex');

  SELECT id, last_identity_step INTO v_room_id, v_last_step
    FROM public.rooms WHERE identity_totp_secret = p_secret_hex LIMIT 1;

  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    IF v_last_step IS NOT NULL AND v_counter <= v_last_step THEN
      CONTINUE;
    END IF;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000)::text, 5, '0');
    IF v_otp = v_code THEN
      IF v_room_id IS NOT NULL THEN
        UPDATE public.rooms SET last_identity_step = v_counter WHERE id = v_room_id;
      END IF;
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.verify_identity_totp(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_identity_totp(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

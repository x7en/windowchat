-- ============================================================================
-- WARNING: DO NOT REPLAY THIS MIGRATION.
-- ============================================================================
-- This legacy migration installs TOTP functions with WRONG digit counts:
--   verify_totp_code (Key B) uses 6 digits instead of 8.
--   verify_identity_totp (Key A) uses 8 digits instead of 5.
--
-- The correct versions are in the baseline schema
-- (20270106000000_baseline_schema.sql) and in the fix migration
-- (20270115000000_fix_totp_digit_counts.sql). If you need to fix a
-- database that went through this old migration, run the fix migration
-- instead — never replay this file.
-- ============================================================================
--
-- Batch 7: O-4, O-7, O-8 — POLARIS hardening (no owner decision needed).
--
-- O-4: Destructive server functions must refuse to operate on rooms
--   flagged is_site_admin = true. A room admin of the POLARIS room could
--   otherwise delete it or wipe its messages.
-- O-7: bcrypt cost raised from the default (6) to 10 for all new and
--   changed password hashes. Existing hashes are not changed.
-- O-8: TOTP replay prevention — store the last accepted time step per
--   room and reject any code at or before it. Clock skew is already
--   ±1 step (kept). Password minimums enforced in the UI.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- O-4: Add is_site_admin check to destructive DB functions.
-- ═══════════════════════════════════════════════════════════════════
-- site_admin_delete_room already checks is_site_admin_user() — it is
-- the site-admin path. The room-admin path (adminDeleteRoom /
-- adminClearRoomMessages) calls deleteRooms/clearMessagesFor which use
-- the service role directly. We add a DB-level guard: a new function
-- the server calls to check that the target room is NOT a site-admin
-- room before performing room-admin destructive actions.

CREATE OR REPLACE FUNCTION public.is_protected_room(p_room_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    (SELECT is_site_admin FROM public.rooms WHERE id = p_room_id),
    false
  );
$$;
REVOKE ALL ON FUNCTION public.is_protected_room(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_protected_room(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-7: Raise bcrypt cost to 10 for new hashes.
-- ═══════════════════════════════════════════════════════════════════
-- change_room_password and create_room / set_recovery_phrase use
-- gen_salt('bf') which defaults to cost 6. We replace them with
-- gen_salt('bf', 10). Existing hashes keep cost 6 until the admin
-- next changes the password (at which point they upgrade).

CREATE OR REPLACE FUNCTION public.change_room_password(p_room_id text, p_new_password text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.rooms SET password_hash = extensions.crypt(nullif(p_new_password, ''), extensions.gen_salt('bf', 10))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.change_room_password(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_room_password(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_recovery_phrase(p_room_id text, p_recovery_phrase text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.rooms SET admin_recovery_hash = extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf', 10))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.set_recovery_phrase(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recovery_phrase(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-8: TOTP replay prevention.
-- ═══════════════════════════════════════════════════════════════════
-- Add columns to track the last accepted time step for each secret.
-- When a code is accepted, we store the counter. Any future code at
-- or before that counter is rejected — a code is single-use.

ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS last_totp_step bigint;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS last_identity_step bigint;

-- verify_totp_code: now records the accepted step and rejects replays.
-- Must become VOLATILE (it writes). Clock skew stays ±1.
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
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 6, '0');
  IF length(v_code) != 6 THEN RETURN false; END IF;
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
    v_otp := lpad((v_binary % 1000000)::text, 6, '0');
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
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 8, '0');
  IF length(v_code) != 8 THEN RETURN false; END IF;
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
    v_otp := lpad((v_binary % 100000000)::text, 8, '0');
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
COMMIT;

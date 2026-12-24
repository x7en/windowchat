-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: room_code_guard_rails (Batch E)
-- Purpose:   Two guard rails for the Room ID fix (PRs #75, #76).
--
--   E1 (F14): Joining by room code no longer skips Key A. For rooms that
--             have Key A (identity_totp) enabled, the room code must be
--             accompanied by the 5-digit Key A suffix, e.g. ROOMCODE-72943.
--             Rooms without Key A work exactly as before (plain room code).
--
--   E2 (F15): verify_room_password is no longer an open password-guessing
--             door. It is revoked from PUBLIC and anon, only members or
--             admins of the room can call it, wrong tries are counted in
--             auth_attempts (same 10-per-10-minutes limit as join_room),
--             and a dummy hash runs for unknown rooms so timing is equal.
--
-- Safe to run twice:  YES. All statements use CREATE OR REPLACE and
--                      REVOKE/GRANT which are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--                      (This is a code PR; the SQL is provided for the owner
--                       to apply manually.)
--
-- Before running, verify the current state:
--   SELECT proname FROM pg_proc WHERE proname IN ('join_room', 'verify_room_password');
--   -- Expected: both functions exist
--
-- After running, verify:
--   -- E1: room_has_identity_totp accepts a room code with suffix
--   SELECT public.room_has_identity_totp('ROOMCODE-00000');
--   -- Should return true if the room has Key A, false otherwise
--
--   -- E2: anon cannot call verify_room_password
--   SET ROLE anon;
--   SELECT public.verify_room_password('any-room', 'any-password');
--   -- Should return false (permission denied or function returns false)
--   RESET ROLE;
--
-- How to undo:  Re-create the old versions of join_room, verify_room_password,
--               room_has_identity_totp, and room_has_totp from migration
--               20270113 and 20270114 (or from the baseline schema).
--               The old versions are in git history.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- E1: join_room — room code with Key A requires the identity suffix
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
  v_code_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;
  v_ip := public.get_client_ip();

  -- M-10: IP-based rate limit (15 join attempts / 10 min per IP)
  IF v_ip IS NOT NULL AND NOT public.check_ip_rate_limit('join_room', 15, 10) THEN
    RETURN NULL;
  END IF;

  -- Try room_code first (room_code is the user-facing Room ID).
  -- E1 fix: For rooms with Key A (identity_totp), the room code must be
  -- accompanied by the 5-digit Key A suffix, e.g. ROOMCODE-72943.
  -- Rooms without Key A accept the plain room code as before.
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NULL THEN
    -- No match on full input. Try stripping a 5-digit suffix (ROOMCODE-72943).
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
    -- E1 fix: If the room has Key A but no suffix was provided, reject.
    -- The room code is static — it cannot replace the dynamic Key A identity.
    IF v_identity_totp IS NOT NULL AND v_suffix IS NULL THEN
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
    -- Suffix (if any) will be verified below in the Key A check.
  ELSE
    v_suffix := NULL;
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

  -- KEY A: Verify identity suffix (TOTP) — for id-based AND room-code joins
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

-- ════════════════════════════════════════════════════════════════════════════
-- E1: room_has_identity_totp — also accept room code with suffix stripped
-- ════════════════════════════════════════════════════════════════════════════
-- The login screen calls this to decide whether to show the Key A hint.
-- With E1, the user may type ROOMCODE-72943. This function must still
-- detect Key A by stripping the suffix before looking up the room code.

CREATE OR REPLACE FUNCTION public.room_has_identity_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Full room code (no suffix).
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE room_code = upper(trim(p_room_id))),
    -- Room code with suffix stripped (ROOMCODE-72943 → ROOMCODE).
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE room_code = upper(trim(substring(trim(p_room_id) from '^(.+)-[0-9]{5}$')))),
    -- Internal id (slug).
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Internal id with suffix stripped (slug-72943 → slug).
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')),
    false
  );
$$;
REVOKE ALL ON FUNCTION public.room_has_identity_totp(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.room_has_identity_totp(text) TO authenticated;

-- Also update room_has_totp to handle the suffix for consistency.
CREATE OR REPLACE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Full room code (no suffix).
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE room_code = upper(trim(p_room_id))),
    -- Room code with suffix stripped (ROOMCODE-72943 → ROOMCODE).
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE room_code = upper(trim(substring(trim(p_room_id) from '^(.+)-[0-9]{5}$')))),
    -- Internal id (slug).
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Internal id with suffix stripped (slug-72943 → slug).
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')
     AND identity_totp_secret IS NOT NULL),
    false
  );
$$;
REVOKE ALL ON FUNCTION public.room_has_totp(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.room_has_totp(text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- E2: verify_room_password — close the open password-guessing door
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.verify_room_password(p_room_id text, p_password text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actual_id text;
  v_hash text;
BEGIN
  -- E2 fix: Only authenticated users can call this.
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- Try room_code first, then fall back to internal id.
  v_actual_id := public.resolve_room_by_code(p_room_id);
  IF v_actual_id IS NULL THEN
    v_actual_id := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  END IF;

  SELECT password_hash INTO v_hash FROM public.rooms WHERE id = v_actual_id;

  -- E2 fix: Only members or admins of this room can verify its password.
  -- This prevents strangers from guessing passwords.
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.room_members WHERE room_id = v_actual_id AND user_id = auth.uid()
    UNION
    SELECT 1 FROM public.rooms WHERE id = v_actual_id AND admin_user_id = auth.uid()
  ) THEN
    -- Dummy hash so timing is equal regardless of whether the room exists.
    PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
    RETURN false;
  END IF;

  -- E2 fix: Rate limit — same as join_room (10 attempts / 10 min per room+user).
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  -- No password set = any password is "correct" (open room).
  IF v_hash IS NULL THEN
    RETURN true;
  END IF;

  IF extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    -- Record failed attempt.
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

-- E2 fix: Revoke from PUBLIC and anon so signed-out visitors cannot call it.
REVOKE ALL ON FUNCTION public.verify_room_password(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_room_password(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

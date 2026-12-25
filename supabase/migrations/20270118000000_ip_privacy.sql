-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: ip_privacy (Batch C1, option ii)
-- Purpose:   IP addresses are no longer stored in plaintext or readable by
--            browsers. Only a salted SHA-256 hash of the IP is kept, in
--            tables that no browser can read. Rate-limit rows are deleted
--            after 15 minutes. IP ban hashes expire after 7 days (the owner
--            can change the number). The account ban (room_bans by user_id)
--            stays permanent. The `join_ip` column on `room_members` is
--            dropped — members can no longer read each other's IPs.
--
-- Safe to run twice:  YES. All table changes use IF NOT EXISTS / DROP IF
--                      EXISTS. All functions use CREATE OR REPLACE.
--                      The salt is generated once and never overwritten.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running, verify:
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'room_members' AND column_name = 'join_ip';
--   -- Expected: join_ip (the column exists before this migration)
--
-- After running, verify:
--   -- The join_ip column is gone.
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'room_members' AND column_name = 'join_ip';
--   -- Expected: no rows
--
--   -- An authenticated member cannot read IPs.
--   SET ROLE authenticated;
--   SELECT has_column_privilege('authenticated', 'public.room_members', 'join_ip', 'SELECT');
--   -- Expected: false or NULL (column does not exist)
--   RESET ROLE;
--
-- How to undo:  This migration is destructive (drops a column and two
--               tables). To undo, restore from the backup taken before
--               running it. The old definitions are in git history.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- 1. app_settings table — stores the IP hashing salt (not in the hash table)
-- ════════════════════════════════════════════════════════════════════════════
-- The salt lives here, not in the IP tables. A leaked hash table does not
-- leak the salt. Browsers cannot read this table (RLS + no grants).

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_settings TO service_role;

-- Generate a random 32-byte salt (64 hex chars) if one does not exist.
INSERT INTO public.app_settings (key, value)
SELECT 'ip_salt', encode(extensions.gen_random_bytes(32), 'hex')
WHERE NOT EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'ip_salt')
ON CONFLICT (key) DO NOTHING;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. member_ip_hashes — per-member IP hash (for kick/ban, not readable by browsers)
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.member_ip_hashes (
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  ip_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
ALTER TABLE public.member_ip_hashes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_ip_hashes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.member_ip_hashes TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. ip_rate_limits — now stores ip_hash (text), not ip_address (inet)
-- ════════════════════════════════════════════════════════════════════════════
-- Drop and recreate: the old data is ephemeral (rate-limit rows) and the
-- column type changes from inet to text.

DROP TABLE IF EXISTS public.ip_rate_limits CASCADE;
CREATE TABLE public.ip_rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_hash text NOT NULL,
  action text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ip_rate_limits_hash_action_time_idx
  ON public.ip_rate_limits (ip_hash, action, attempted_at DESC);
ALTER TABLE public.ip_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ip_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ip_rate_limits TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. room_ip_bans — now stores ip_hash (text) with expiration
-- ════════════════════════════════════════════════════════════════════════════
-- Bans expire after 7 days (configurable by the owner). The old table stored
-- raw inet addresses readable by room admins. Now only SECURITY DEFINER
-- functions can read the hashes.

DROP TABLE IF EXISTS public.room_ip_bans CASCADE;
CREATE TABLE public.room_ip_bans (
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  ip_hash text NOT NULL,
  banned_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  PRIMARY KEY (room_id, ip_hash)
);
ALTER TABLE public.room_ip_bans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.room_ip_bans FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.room_ip_bans TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. get_client_ip — use the LAST x-forwarded-for value, handle bad headers
-- ════════════════════════════════════════════════════════════════════════════
-- The first x-forwarded-for value can be set by the client. The platform
-- proxy appends the real IP at the end. A bad or missing header returns
-- NULL instead of raising an error.
-- DROP first: the baseline defines this as LANGUAGE sql, we need plpgsql
-- for exception handling.

DROP FUNCTION IF EXISTS public.get_client_ip() CASCADE;

CREATE OR REPLACE FUNCTION public.get_client_ip()
RETURNS inet
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_header text;
  v_parts text[];
  v_ip text;
BEGIN
  BEGIN
    v_header := current_setting('request.headers', true)::json->>'x-forwarded-for';
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  IF v_header IS NULL OR v_header = '' THEN
    RETURN NULL;
  END IF;
  -- Use the LAST value (set by the platform proxy, not the client).
  v_parts := string_to_array(trim(v_header), ',');
  v_ip := trim(v_parts[array_length(v_parts, 1)]);
  BEGIN
    RETURN NULLIF(v_ip, '')::inet;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
END;
$$;
REVOKE ALL ON FUNCTION public.get_client_ip() FROM PUBLIC, anon, authenticated;
-- No EXECUTE grant: only SECURITY DEFINER functions call this internally.

-- ════════════════════════════════════════════════════════════════════════════
-- 6. hash_ip — internal helper: salted SHA-256 of an inet
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.hash_ip(p_ip inet)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT encode(
    extensions.digest(
      (SELECT value FROM public.app_settings WHERE key = 'ip_salt') || p_ip::text,
      'sha256'::text
    ),
    'hex'
  )
$$;
REVOKE ALL ON FUNCTION public.hash_ip(inet) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 7. check_ip_rate_limit — uses hashed IP, not callable by browsers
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
-- No EXECUTE grant: only SECURITY DEFINER functions call this internally.

-- ════════════════════════════════════════════════════════════════════════════
-- 8. can_create_anon_session — keep compatible but use the new rate limiter
-- ════════════════════════════════════════════════════════════════════════════
-- This function is unused (PR #64 removed the call), but keep it working.

CREATE OR REPLACE FUNCTION public.can_create_anon_session()
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.check_ip_rate_limit('anon_session', 5, 15)
$$;
REVOKE ALL ON FUNCTION public.can_create_anon_session() FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 9. kick_room_member — ban the IP hash from member_ip_hashes
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ip_hash text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  IF p_user_id = auth.uid() THEN RETURN false; END IF;
  -- Get the IP hash before removing the member.
  SELECT ip_hash INTO v_ip_hash FROM public.member_ip_hashes
  WHERE room_id = p_room_id AND user_id = p_user_id;
  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  DELETE FROM public.member_ip_hashes WHERE room_id = p_room_id AND user_id = p_user_id;
  INSERT INTO public.room_bans (room_id, user_id) VALUES (p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;
  IF v_ip_hash IS NOT NULL THEN
    INSERT INTO public.room_ip_bans (room_id, ip_hash, banned_at, expires_at)
    VALUES (p_room_id, v_ip_hash, now(), now() + interval '7 days')
    ON CONFLICT (room_id, ip_hash) DO UPDATE
      SET banned_at = now(), expires_at = now() + interval '7 days';
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.kick_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kick_room_member(text, uuid) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 10. join_room — no join_ip column, use IP hash for rate limit + ban check
-- ════════════════════════════════════════════════════════════════════════════
-- Includes the E1 fix (room code with Key A requires suffix) from migration
-- 20270117, plus the C1 IP privacy changes.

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
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;
  v_ip := public.get_client_ip();
  IF v_ip IS NOT NULL THEN
    v_ip_hash := public.hash_ip(v_ip);
    -- M-10: IP-based rate limit (15 join attempts / 10 min per IP)
    IF NOT public.check_ip_rate_limit('join_room', 15, 10) THEN
      RETURN NULL;
    END IF;
  END IF;

  -- Try room_code first (room_code is the user-facing Room ID).
  -- E1 fix: For rooms with Key A (identity_totp), the room code must be
  -- accompanied by the 5-digit Key A suffix, e.g. ROOMCODE-72943.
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
  IF v_ip_hash IS NOT NULL AND EXISTS (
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
  -- Only insert if we have a hash (the IP may be NULL in test environments
  -- or when the platform does not set the header).
  IF v_ip_hash IS NOT NULL THEN
    INSERT INTO public.member_ip_hashes (room_id, user_id, ip_hash)
    VALUES (v_actual_id, auth.uid(), v_ip_hash)
    ON CONFLICT (room_id, user_id) DO UPDATE SET ip_hash = EXCLUDED.ip_hash, updated_at = now();
  END IF;

  -- Add membership (no join_ip column).
  INSERT INTO public.room_members (room_id, user_id)
  VALUES (v_actual_id, auth.uid())
  ON CONFLICT (room_id, user_id) DO NOTHING;
  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.join_room(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room(text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 11. admin_list_ip_bans — return hashes (not readable IPs), with expiration
-- ════════════════════════════════════════════════════════════════════════════
-- DROP first: the return type changes from TABLE(ip_address inet, ...) to
-- TABLE(ip_hash text, ..., expires_at timestamptz).

DROP FUNCTION IF EXISTS public.admin_list_ip_bans(text) CASCADE;

CREATE OR REPLACE FUNCTION public.admin_list_ip_bans(p_room_id text)
RETURNS TABLE (ip_hash text, banned_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT b.ip_hash, b.banned_at, b.expires_at
  FROM public.room_ip_bans b WHERE b.room_id = p_room_id AND b.expires_at > now();
END;
$$;
REVOKE ALL ON FUNCTION public.admin_list_ip_bans(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_ip_bans(text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 11b. unban_room_ip — now takes an ip_hash (admins see hashes, not IPs)
-- ════════════════════════════════════════════════════════════════════════════
-- DROP first: the parameter type changes from inet to text.

DROP FUNCTION IF EXISTS public.unban_room_ip(text, inet) CASCADE;
CREATE FUNCTION public.unban_room_ip(p_room_id text, p_ip_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  DELETE FROM public.room_ip_bans WHERE room_id = p_room_id AND ip_hash = p_ip_hash;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.unban_room_ip(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unban_room_ip(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 12. Drop the join_ip column from room_members
-- ════════════════════════════════════════════════════════════════════════════
-- This is the core privacy fix: members can no longer read each other's IPs.
-- The column is gone entirely — a column-level REVOKE is not sufficient
-- while a table-level SELECT grant exists (see review F5).

ALTER TABLE public.room_members DROP COLUMN IF EXISTS join_ip;

NOTIFY pgrst, 'reload schema';

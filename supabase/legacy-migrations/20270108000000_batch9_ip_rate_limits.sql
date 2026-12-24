-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️  DO NOT REPLAY — LEGACY MIGRATION (already in baseline_schema.sql)
-- ════════════════════════════════════════════════════════════════════════════
-- Everything in this file (tables, indexes, policies, functions, the join_room
-- rewrite) is already present in supabase/migrations/20270106000000_baseline_schema.sql.
--
-- Additionally, this file creates a captcha_verifications table that was
-- removed in migration 20270116 (CAPTCHA removal). Running this on a fresh
-- database would recreate an unwanted table and fail on duplicate indexes.
--
-- Running this on a fresh database built from the baseline is unnecessary.
-- Running it on the live database is unnecessary (already applied).
-- ════════════════════════════════════════════════════════════════════════════
--
-- Batch 9: M-4 / M-10 — IP-based rate limiting, IP bans, CAPTCHA support.
--
-- Autopsy items addressed:
--   #14: No IP-based rate limiting — per-user (UUID) limits are bypassed by
--        creating many anonymous sessions. Add IP-based limits.
--   #33: Room ban bypassed by creating a new anonymous session — banned by
--        user_id but anonymous users get a new UUID each session. Add IP bans.
--
-- M-10: IP-based rate limits for join_room and anonymous session creation.
-- M-4:  CAPTCHA gate for anonymous sign-in (verified via Edge Function;
--       this migration adds the server-side tracking table).

-- ── Helper: extract client IP from Supabase request headers ──────────
-- Supabase's API gateway sets the X-Forwarded-For header. PostgREST exposes
-- request headers via current_setting('request.headers', true).
CREATE OR REPLACE FUNCTION public.get_client_ip()
RETURNS inet
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(split_part(
    current_setting('request.headers', true)::json->>'x-forwarded-for',
    ',', 1
  ), '')::inet
$$;
REVOKE ALL ON FUNCTION public.get_client_ip() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_ip() TO authenticated;

-- ── IP rate limiting table ───────────────────────────────────────────
-- Tracks rate-limited actions by IP address. Each row is one attempt.
CREATE TABLE IF NOT EXISTS public.ip_rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_address inet NOT NULL,
  action text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ip_rate_limits_ip_action_time_idx
  ON public.ip_rate_limits (ip_address, action, attempted_at DESC);

ALTER TABLE public.ip_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ip_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ip_rate_limits TO service_role;

-- ── IP-based room bans (item 33) ─────────────────────────────────────
-- When a user is kicked/banned, their last known IP is also banned so they
-- can't bypass by creating a new anonymous session.
CREATE TABLE IF NOT EXISTS public.room_ip_bans (
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  ip_address inet NOT NULL,
  banned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, ip_address)
);
ALTER TABLE public.room_ip_bans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.room_ip_bans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.room_ip_bans TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.room_ip_bans TO service_role;

-- Only the room admin can see which IPs are banned.
CREATE POLICY ipbans_select_admin ON public.room_ip_bans FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rooms WHERE id = room_id AND admin_user_id = auth.uid()));

-- ── Record join IP in room_members ───────────────────────────────────
ALTER TABLE public.room_members ADD COLUMN IF NOT EXISTS join_ip inet;

-- ── Rate-limit check helper ──────────────────────────────────────────
-- Returns true if the current IP is under the rate limit for the given
-- action, false if over. Always inserts an attempt row (so even a successful
-- action counts toward the limit). Called from join_room and other sensitive
-- functions.
CREATE OR REPLACE FUNCTION public.check_ip_rate_limit(
  p_action text,
  p_max integer DEFAULT 10,
  p_window_minutes integer DEFAULT 10
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ip inet;
BEGIN
  v_ip := public.get_client_ip();
  IF v_ip IS NULL THEN
    -- Can't determine IP — allow but don't track (fail open for legitimate
    -- clients behind proxies that strip X-Forwarded-For).
    RETURN true;
  END IF;
  IF (SELECT count(*) FROM public.ip_rate_limits
      WHERE ip_address = v_ip AND action = p_action
      AND attempted_at > now() - (p_window_minutes || ' minutes')::interval) >= p_max THEN
    RETURN false;
  END IF;
  INSERT INTO public.ip_rate_limits (ip_address, action) VALUES (v_ip, p_action);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.check_ip_rate_limit(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_ip_rate_limit(text, integer, integer) TO authenticated;

-- ── Anonymous session pre-check (M-10) ───────────────────────────────
-- Called before signInAnonymously(). Returns true if the IP is under the
-- rate limit for anonymous session creation (5 per 15 minutes).
CREATE OR REPLACE FUNCTION public.can_create_anon_session()
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN public.check_ip_rate_limit('anon_session', 5, 15);
END;
$$;
REVOKE ALL ON FUNCTION public.can_create_anon_session() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_create_anon_session() TO authenticated;

-- ── CAPTCHA verification table (M-4) ─────────────────────────────────
-- Records verified CAPTCHA tokens so they can't be replayed. The Edge
-- Function inserts a row after verifying with Cloudflare; the client then
-- proceeds with anonymous sign-in.
CREATE TABLE IF NOT EXISTS public.captcha_verifications (
  token_hash text PRIMARY KEY,
  verified_at timestamptz NOT NULL DEFAULT now(),
  ip_address inet,
  used boolean NOT NULL DEFAULT false
);
ALTER TABLE public.captcha_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.captcha_verifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.captcha_verifications TO service_role;

-- ── Update kick_room_member to also ban IP (item 33) ─────────────────
CREATE OR REPLACE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ip inet;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  IF p_user_id = auth.uid() THEN RETURN false; END IF;
  -- Record the banned user's last known join IP for IP-based ban.
  SELECT join_ip INTO v_ip FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  INSERT INTO public.room_bans (room_id, user_id) VALUES (p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;
  IF v_ip IS NOT NULL THEN
    INSERT INTO public.room_ip_bans (room_id, ip_address) VALUES (p_room_id, v_ip)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.kick_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kick_room_member(text, uuid) TO authenticated;

-- ── Update join_room: IP rate limit + IP ban check + record join IP ──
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
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;
  v_ip := public.get_client_ip();

  -- ── M-10: IP-based rate limit (15 join attempts / 10 min per IP) ──
  IF v_ip IS NOT NULL AND NOT public.check_ip_rate_limit('join_room', 15, 10) THEN
    RETURN NULL;
  END IF;

  -- ── Resolve the actual room ID ──────────────────────────────────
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

  -- ── Per-caller rate limit ───────────────────────────────────────
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- ── Banned users cannot rejoin (by user_id) ────────────────────
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_actual_id AND user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;

  -- ── Item 33: Banned IPs cannot rejoin ──────────────────────────
  IF v_ip IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.room_ip_bans WHERE room_id = v_actual_id AND ip_address = v_ip
  ) THEN
    RETURN NULL;
  END IF;

  -- ── KEY A: Verify identity suffix (TOTP) ───────────────────────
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

  -- ── KEY B: Password TOTP check ──────────────────────────────────
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- ── Record join IP and add membership ───────────────────────────
  INSERT INTO public.room_members (room_id, user_id, join_ip)
  VALUES (v_actual_id, auth.uid(), v_ip)
  ON CONFLICT (room_id, user_id) DO UPDATE SET join_ip = EXCLUDED.join_ip;
  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.join_room(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room(text, text, text) TO authenticated;

-- ── Unban IP (admin can lift an IP ban) ──────────────────────────────
CREATE OR REPLACE FUNCTION public.unban_room_ip(p_room_id text, p_ip_address inet) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  DELETE FROM public.room_ip_bans WHERE room_id = p_room_id AND ip_address = p_ip_address;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.unban_room_ip(text, inet) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unban_room_ip(text, inet) TO authenticated;

-- ── List IP bans for a room (admin view) ────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_list_ip_bans(p_room_id text)
RETURNS TABLE (ip_address inet, banned_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT ip_address, banned_at FROM public.room_ip_bans WHERE room_id = p_room_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_list_ip_bans(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_ip_bans(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

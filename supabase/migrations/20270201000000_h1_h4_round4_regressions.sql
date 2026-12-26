-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: round 4 regression fixes (Batch H: H1, H2, H3, H4)
-- Purpose:   Fix two regressions introduced by migration 20270126 (G1) and
--            close two guard gaps found in round 4 review.
--
--   H1  kick_room_member crashes ("column join_ip does not exist"). The G1
--       rewrite brought back a pre-C1 body that uses the removed join_ip
--       column and the old room_ip_bans schema (ip_address). This restores
--       the C1 logic (member_ip_hashes / ip_hash / 7-day ban) and KEEPS the
--       G1 guards (POLARIS: active session + sensitive step-up; no self-kick).
--   H2  enable_room_totp swaps Key B in ONE step even with the switch
--       enforce_totp_replacement ON. The same G1 rewrite dropped the guard
--       that B3 added. The guard is restored. With the switch ON the only
--       way to replace Key B is begin_totp_replacement -> confirm_totp_replacement.
--   H3  Any signed-in browser of the room admin can read and DELETE rows of
--       polaris_recovery_codes straight from the table. The app never does
--       that (only SECURITY DEFINER functions do). Direct access removed.
--   H4  unban_room_member had no session / step-up guard (its twin
--       unban_room_ip has one). Same guard added.
--
-- Safe to run twice:  YES (CREATE OR REPLACE / REVOKE are repeatable).
-- Touches data:       NO. No rows are changed, no key is rotated.
-- Affects live DB:    only when the owner runs it (after the usual backup).
--
-- Before running (read-only, optional):
--   SELECT has_table_privilege('authenticated','public.polaris_recovery_codes','DELETE');
--   -- true today
-- After running:
--   the same query -> false, and kick_room_member works.
-- How to undo: re-create the old function bodies from migration 20270126 and
--   GRANT SELECT, DELETE ON public.polaris_recovery_codes TO authenticated;
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- H1: kick + ban, C1 version (member_ip_hashes) with the G1 guards
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_ip_hash text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: active admin session + fresh code (sensitive) when the switches are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'sensitive') THEN RETURN false; END IF;
  IF p_user_id = auth.uid() THEN RETURN false; END IF;

  -- C1: we only ever store a salted hash of the network address, never the address.
  SELECT m.ip_hash INTO v_ip_hash
    FROM public.member_ip_hashes m
    WHERE m.room_id = p_room_id AND m.user_id = p_user_id;

  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  DELETE FROM public.member_ip_hashes WHERE room_id = p_room_id AND user_id = p_user_id;
  INSERT INTO public.room_bans (room_id, user_id) VALUES (p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;

  -- The network ban lasts 7 days and is refreshed if the same network is banned again.
  IF v_ip_hash IS NOT NULL THEN
    INSERT INTO public.room_ip_bans (room_id, ip_hash, banned_at, expires_at)
    VALUES (p_room_id, v_ip_hash, now(), now() + interval '7 days')
    ON CONFLICT (room_id, ip_hash) DO UPDATE
      SET banned_at = now(), expires_at = now() + interval '7 days';
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.kick_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kick_room_member(text, uuid) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H2: one-step Key B replacement must be refused when the switch is ON
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.enable_room_totp(p_room_id text, p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_existing_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: active admin session when the switch is ON. No step-up here: this is
  -- also the very first setup, when there is no code to step up with yet.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  -- The new code proves the admin really added the new secret to the app.
  IF NOT public.verify_totp_code(p_secret_hex, p_code) THEN
    RETURN false;
  END IF;
  -- B3 / G3: when a Key B already exists and the switch is ON, replacing it in
  -- one step is refused. Use begin_totp_replacement + confirm_totp_replacement.
  SELECT r.totp_secret INTO v_existing_secret FROM public.rooms r WHERE r.id = p_room_id;
  IF v_existing_secret IS NOT NULL AND public.security_flag('enforce_totp_replacement') THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = p_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.enable_room_totp(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enable_room_totp(text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- H3: recovery codes are only reachable through the functions
-- ════════════════════════════════════════════════════════════════════════════
-- (the SECURITY DEFINER functions run as the table owner and keep working)

REVOKE SELECT, DELETE ON public.polaris_recovery_codes FROM authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════════
-- H4: unban the account needs the same guard as unban the network
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.unban_room_member(p_room_id text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- G1: require active session + sensitive step-up when flags are ON.
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'sensitive') THEN RETURN false; END IF;
  DELETE FROM public.room_bans WHERE room_id = p_room_id AND user_id = p_user_id;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.unban_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unban_room_member(text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

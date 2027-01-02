-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: admin_security_status + cleanup_auth_attempts (Batch I4 + I6)
-- Purpose:   I4 part A: admin_security_status(room) — the answer the POLARIS
--            dashboard needs ("has this room Key A / Key B?") but only for
--            the admin of that room with an active session. For anybody else
--            it returns no rows.
--            I4 part B: revoke room_has_totp and room_has_identity_totp from
--            authenticated, so a stranger can no longer test room names.
--            I6: cleanup_auth_attempts only callable by service_role, keep
--            rows for 70 minutes.
--
-- Safe to run twice:  YES (CREATE OR REPLACE, REVOKE idempotent).
-- Touches data:       NO.
-- Affects live DB:    only when the owner runs it (after the usual backup).
--
-- RUN ORDER:  Deploy the app FIRST (the dashboard calls admin_security_status
--             instead of room_has_totp). Then run this migration. Part B
--             revokes the old functions — if it runs before the app is
--             deployed, the old dashboard cannot load TOTP status.
--
-- How to undo:
--   Part A: DROP FUNCTION public.admin_security_status(text);
--   Part B: GRANT EXECUTE ON FUNCTION public.room_has_totp(text),
--           public.room_has_identity_totp(text) TO authenticated;
--   I6:     Re-run the baseline definition of cleanup_auth_attempts.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- I4 part A: admin_security_status — the dashboard's own answer, admin only
-- ════════════════════════════════════════════════════════════════════════════
-- Resolves the room the same way room_has_totp does (internal id, room code,
-- either with or without a 5-digit suffix), then answers ONLY if the caller
-- is that room's admin with an active admin session. For anybody else it
-- returns no rows at all, exactly as for a room that does not exist.

CREATE OR REPLACE FUNCTION public.admin_security_status(p_room_id text)
RETURNS TABLE (has_password_totp boolean, has_identity_totp boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room record;
BEGIN
  IF auth.uid() IS NULL OR p_room_id IS NULL THEN RETURN; END IF;

  SELECT r.id, r.admin_user_id, r.totp_secret, r.identity_totp_secret INTO v_room
    FROM public.rooms r
   WHERE r.id        = p_room_id
      OR r.room_code = upper(trim(p_room_id))
      OR r.room_code = upper(trim(substring(trim(p_room_id) from '^(.+)-[0-9]{5}$')))
      OR r.id        = substring(p_room_id from '^(.+)-[0-9]{5}$')
   ORDER BY (r.id = p_room_id) DESC, (r.room_code = upper(trim(p_room_id))) DESC
   LIMIT 1;

  IF NOT FOUND THEN RETURN; END IF;
  IF v_room.admin_user_id IS DISTINCT FROM auth.uid() THEN RETURN; END IF;
  IF NOT public.has_active_admin_session(v_room.id) THEN RETURN; END IF;

  RETURN QUERY SELECT (v_room.totp_secret IS NOT NULL), (v_room.identity_totp_secret IS NOT NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_security_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_security_status(text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- I4 part B: close the two public "does this room use an authenticator?" functions
-- ════════════════════════════════════════════════════════════════════════════
-- Nothing inside the database calls these two functions (checked), and the
-- only caller in the app was PolarisDashboard.tsx, which now calls
-- admin_security_status instead. After this, a signed-in visitor (every
-- visitor is one, because of anonymous sign-in) gets "permission denied"
-- if they try to ask whether a room uses an authenticator.
REVOKE ALL ON FUNCTION public.room_has_totp(text), public.room_has_identity_totp(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.room_has_totp(text), public.room_has_identity_totp(text)
  TO service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- I6: only the scheduler may prune auth_attempts; keep 70 minutes
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.cleanup_auth_attempts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_deleted integer;
BEGIN
  -- 70 minutes: the longest look-back any limiter uses is one hour (the
  -- per-room recovery budget). Older rows are dead weight.
  DELETE FROM public.auth_attempts WHERE attempted_at < now() - interval '70 minutes';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.cleanup_auth_attempts() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.cleanup_auth_attempts() TO service_role;

NOTIFY pgrst, 'reload schema';

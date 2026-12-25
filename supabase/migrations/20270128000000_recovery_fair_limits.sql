-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: recovery_fair_limits (Batch G5 + G7)
-- Purpose:   G5: One pending recovery request per room. cancel_recovery
--            cancels ALL pending + burns the recovery phrase.
--            G7: Fair rate limits (per-account + per-room), separate
--            counters per method, revoke anon on use_recovery_code,
--            drop start_phrase_recovery (replaced by reclaim_admin).
--
-- Safe to run twice:  YES. All statements are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT count(*) FROM pg_proc WHERE proname = 'start_phrase_recovery';
--   -- Expected: 1 (old function still exists)
--
-- After running:
--   SELECT count(*) FROM pg_proc WHERE proname = 'start_phrase_recovery';
--   -- Expected: 0 (dropped)
--
--   SELECT has_table_privilege('anon', 'public.use_recovery_code(text, text)', 'EXECUTE');
--   -- Expected: false (anon can't call it anymore)
--
-- How to undo:  Re-create start_phrase_recovery from git history.
--               GRANT EXECUTE ON use_recovery_code TO anon.
--               DROP INDEX polaris_recovery_alerts_one_pending_per_room.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- G7: Add method column to auth_attempts (separate counters per method)
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.auth_attempts
  ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'join';

-- Update the index to cover method-based lookups.
DROP INDEX IF EXISTS public.auth_attempts_user_room_time_idx;
CREATE INDEX auth_attempts_user_room_time_idx
  ON public.auth_attempts (user_id, room_id, method, attempted_at);

-- ════════════════════════════════════════════════════════════════════════════
-- G5: Partial unique index — one pending recovery request per room
-- ════════════════════════════════════════════════════════════════════════════
-- Before creating the index, cancel any duplicate pending alerts (keep
-- the oldest one per room). This is safe — the admin can re-trigger
-- recovery if needed.

WITH ranked AS (
  SELECT id, room_id,
    ROW_NUMBER() OVER (PARTITION BY room_id ORDER BY created_at) AS rn
  FROM public.polaris_recovery_alerts
  WHERE status = 'pending'
)
UPDATE public.polaris_recovery_alerts a
  SET status = 'cancelled'
  FROM ranked
  WHERE a.id = ranked.id AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS polaris_recovery_alerts_one_pending_per_room
  ON public.polaris_recovery_alerts (room_id)
  WHERE status = 'pending';

-- ════════════════════════════════════════════════════════════════════════════
-- G5: cancel_recovery — now cancels ALL pending for the room + burns phrase
-- ════════════════════════════════════════════════════════════════════════════
-- Old: cancelled one alert by ID.
-- New: looks up the room from the alert ID, cancels ALL pending alerts
--      for that room, and burns the recovery phrase (admin_recovery_hash = NULL).
--      Recovery codes still work — they use a separate table.
-- The p_alert_id parameter is kept for API compatibility (frontend passes
-- the alert ID it got from list_recovery_alerts).

CREATE OR REPLACE FUNCTION public.cancel_recovery(p_alert_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_room_id text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- Find the room for this alert and verify the caller is the admin.
  SELECT a.room_id INTO v_room_id
    FROM public.polaris_recovery_alerts a
    JOIN public.rooms r ON r.id = a.room_id
    WHERE a.id = p_alert_id AND r.admin_user_id = auth.uid();
  IF v_room_id IS NULL THEN RETURN false; END IF;

  -- G5: Cancel ALL pending alerts for this room (not just one).
  UPDATE public.polaris_recovery_alerts
    SET status = 'cancelled'
    WHERE room_id = v_room_id AND status = 'pending';

  -- G5: Burn the recovery phrase so the attacker can't try again.
  -- Recovery codes are untouched (separate table).
  UPDATE public.rooms
    SET admin_recovery_hash = NULL
    WHERE id = v_room_id AND admin_user_id = auth.uid();

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_recovery(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_recovery(uuid) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G7: Fair rate-limit helper for recovery attempts
-- ════════════════════════════════════════════════════════════════════════════
-- Returns true if the caller is within the fair limits:
--   Per-account: 10 recovery attempts per 10 minutes (across ALL rooms)
--   Per-room:    100 recovery attempts per hour (by ALL users)
-- Checks the given method ('phrase' or 'code') separately.

CREATE OR REPLACE FUNCTION public.check_recovery_rate_limit(
  p_room_id text, p_method text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account_count integer;
  v_room_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- Per-account: max 10 attempts per 10 minutes (any room, this method).
  SELECT count(*) INTO v_account_count
    FROM public.auth_attempts
    WHERE user_id = auth.uid()
      AND method = p_method
      AND attempted_at > now() - interval '10 minutes';

  -- Per-room: max 100 attempts per hour (any user, this method).
  SELECT count(*) INTO v_room_count
    FROM public.auth_attempts
    WHERE room_id = p_room_id
      AND method = p_method
      AND attempted_at > now() - interval '1 hour';

  RETURN v_account_count < 10 AND v_room_count < 100;
END;
$$;
REVOKE ALL ON FUNCTION public.check_recovery_rate_limit(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_recovery_rate_limit(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G5+G7: reclaim_admin — check existing pending, fair rate limits
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
  v_code_id text;
  v_pending_id uuid;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- Resolve room by code first, then by slug/suffix.
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
  ELSE
    SELECT id INTO v_actual_id FROM public.rooms WHERE id = v_input;
    IF v_actual_id IS NULL THEN
      v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
      IF v_actual_id IS NULL THEN RETURN NULL; END IF;
    END IF;
  END IF;

  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
    FROM public.rooms WHERE id = v_actual_id FOR UPDATE;

  IF NOT FOUND THEN RETURN NULL; END IF;

  -- G7: Fair rate limits — per-account (10/10min) + per-room (100/hour).
  IF NOT public.check_recovery_rate_limit(v_actual_id, 'phrase') THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check.
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id, method) VALUES (v_actual_id, auth.uid(), 'phrase');
    RETURN NULL;
  END IF;

  -- ── When the flag is OFF: instant takeover (anti-lockout, as today) ──
  IF NOT public.security_flag('enforce_recovery_delay') THEN
    UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
    DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
    INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
    RETURN v_actual_id;
  END IF;

  -- ── When the flag is ON: delayed phrase path ──
  -- Check if there is a pending phrase request that has passed the 24h delay.
  SELECT id INTO v_pending_id FROM public.polaris_recovery_alerts
    WHERE room_id = v_actual_id
      AND method = 'phrase'
      AND status = 'pending'
      AND completes_at IS NOT NULL
      AND now() >= completes_at
    ORDER BY created_at DESC LIMIT 1;

  IF v_pending_id IS NOT NULL THEN
    -- 24h has passed — complete the recovery.
    UPDATE public.polaris_recovery_alerts SET status = 'completed' WHERE id = v_pending_id;
    UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
    DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
    INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
    RETURN v_actual_id;
  END IF;

  -- G5: Check if there's already a pending request (not yet 24h).
  -- The unique index prevents duplicates, but we check first to avoid
  -- an error and give the caller a clear "wait" signal.
  IF EXISTS (SELECT 1 FROM public.polaris_recovery_alerts
      WHERE room_id = v_actual_id
        AND method = 'phrase'
        AND status = 'pending') THEN
    INSERT INTO public.auth_attempts (room_id, user_id, method) VALUES (v_actual_id, auth.uid(), 'phrase');
    RETURN NULL;
  END IF;

  -- Create a pending request + alert.
  PERFORM public.send_recovery_alert(v_actual_id, 'phrase', 'pending');
  INSERT INTO public.auth_attempts (room_id, user_id, method) VALUES (v_actual_id, auth.uid(), 'phrase');

  -- Return NULL — recovery is pending, not complete.
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.reclaim_admin(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclaim_admin(text, text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G7: use_recovery_code — add rate limiting, revoke anon
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.use_recovery_code(p_room_id text, p_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_match uuid;
  v_actual_id text;
  v_code_id text;
  old_admin uuid;
BEGIN
  IF p_code IS NULL OR length(p_code) = 0 THEN RETURN NULL; END IF;

  -- Resolve room by code first, then by slug.
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
  ELSE
    v_actual_id := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  END IF;

  -- G7: Fair rate limits — per-account (10/10min) + per-room (100/hour).
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  IF NOT public.check_recovery_rate_limit(v_actual_id, 'code') THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_match FROM public.polaris_recovery_codes
    WHERE room_id = v_actual_id
      AND used_at IS NULL
      AND extensions.crypt(p_code, code_hash) = code_hash
    LIMIT 1;

  IF v_match IS NULL THEN
    -- G7: Record the failed attempt for rate limiting.
    INSERT INTO public.auth_attempts (room_id, user_id, method) VALUES (v_actual_id, auth.uid(), 'code');
    RETURN NULL;
  END IF;

  -- Mark the code as used (one-time).
  UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_match;

  -- Record the alert as completed.
  PERFORM public.send_recovery_alert(v_actual_id, 'code', 'completed');

  -- B4 fix: actually complete recovery — make the caller the admin.
  SELECT admin_user_id INTO old_admin FROM public.rooms WHERE id = v_actual_id;
  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
  IF old_admin IS NOT NULL AND old_admin != auth.uid() THEN
    DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
  END IF;
  INSERT INTO public.room_members (room_id, user_id)
    VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;

  RETURN v_actual_id;
END;
$$;
-- G7: Revoke anon — only authenticated users can use recovery codes.
-- This ties recovery attempts to an account, making per-account rate
-- limits effective.
REVOKE ALL ON FUNCTION public.use_recovery_code(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.use_recovery_code(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G7: Drop start_phrase_recovery (replaced by reclaim_admin)
-- ════════════════════════════════════════════════════════════════════════════
-- reclaim_admin (with flag ON) creates the same pending alert with 24h
-- delay. start_phrase_recovery is no longer called by the frontend.

DROP FUNCTION IF EXISTS public.start_phrase_recovery(text, text) CASCADE;

NOTIFY pgrst, 'reload schema';

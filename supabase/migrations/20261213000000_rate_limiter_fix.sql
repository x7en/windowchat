-- Migration: fix the rate limiter so it limits the caller, not the room.
--
-- Before: auth_attempts counted per room_id, and the row was inserted BEFORE
-- password verification. Ten legitimate joins locked the room for everyone.
--
-- After: auth_attempts counts per (room_id, user_id). The row is inserted
-- only after a FAILED password check. An attacker locks themselves out,
-- not the room. A successful join inserts nothing.

-- Add a user_id column so the limiter can track who is trying, not just where.
ALTER TABLE public.auth_attempts
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE;

-- Replace the room-only index with one that covers the per-user lookup.
DROP INDEX IF EXISTS public.auth_attempts_room_time_idx;
CREATE INDEX auth_attempts_user_room_time_idx
  ON public.auth_attempts (user_id, room_id, attempted_at);

-- Remove old rows that have no user_id (from the previous scheme).
DELETE FROM public.auth_attempts WHERE user_id IS NULL;

-- join_room: rate-limit per caller, record only failures.
CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  -- Lock out THIS caller, not the room, if they have made too many attempts.
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  SELECT password_hash INTO v_hash FROM public.rooms WHERE id = v_id;

  -- Record the attempt only on a FAILURE — never on success or a missing room.
  IF NOT FOUND OR (v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- reclaim_admin: same fix — per-caller, failures only.
CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
  FROM public.rooms WHERE id = v_id FOR UPDATE;

  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_id;
  DELETE FROM public.room_members WHERE room_id = v_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- Periodic cleanup: remove attempt rows older than 30 minutes. The limiter
-- only looks back 10 minutes, so anything older is dead weight.
CREATE OR REPLACE FUNCTION public.cleanup_auth_attempts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.auth_attempts WHERE attempted_at < now() - interval '30 minutes';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;
GRANT EXECUTE ON FUNCTION public.cleanup_auth_attempts() TO service_role;
REVOKE EXECUTE ON FUNCTION public.cleanup_auth_attempts() FROM PUBLIC;

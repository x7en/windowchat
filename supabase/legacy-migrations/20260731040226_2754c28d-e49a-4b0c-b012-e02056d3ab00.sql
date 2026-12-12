CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Rename media_url -> media_path (bare storage path, no signed URL)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name = 'messages' AND column_name = 'media_url') THEN
    ALTER TABLE public.messages RENAME COLUMN media_url TO media_path;
  END IF;
END $$;

-- Hide secret columns from clients; expose the rest via a security_invoker view.
REVOKE SELECT ON public.rooms FROM authenticated;
GRANT SELECT (id, name, admin_user_id, created_by, created_at) ON public.rooms TO authenticated;

DROP VIEW IF EXISTS public.rooms_public;
CREATE VIEW public.rooms_public WITH (security_invoker = true) AS
  SELECT id, name, admin_user_id, created_by, created_at FROM public.rooms;
GRANT SELECT ON public.rooms_public TO authenticated;

DROP FUNCTION IF EXISTS public.create_room(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.create_room(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_room(p_name TEXT, p_password TEXT, p_recovery_phrase TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE v_room_id TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RAISE EXCEPTION 'Recovery phrase must be at least 8 characters';
  END IF;
  v_room_id := lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g'));
  v_room_id := trim(both '-' from v_room_id);
  IF v_room_id = '' THEN RAISE EXCEPTION 'Room name must contain at least one letter or number'; END IF;
  IF EXISTS (SELECT 1 FROM rooms WHERE id = v_room_id) THEN
    RAISE EXCEPTION 'That room name is taken — try another';
  END IF;
  INSERT INTO rooms (id, name, password_hash, admin_user_id, created_by, admin_recovery_hash)
  VALUES (v_room_id, p_name,
    CASE WHEN p_password IS NULL OR p_password = '' THEN NULL ELSE crypt(p_password, gen_salt('bf')) END,
    auth.uid(), auth.uid()::text, crypt(p_recovery_phrase, gen_salt('bf')));
  INSERT INTO room_members (room_id, user_id) VALUES (v_room_id, auth.uid());
  RETURN v_room_id;
END; $$;

CREATE OR REPLACE FUNCTION public.join_room(p_room_id TEXT, p_password TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE v_hash TEXT; v_id TEXT; v_found BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  v_id := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  IF (SELECT COUNT(*) FROM auth_attempts WHERE room_id = v_id AND attempted_at > NOW() - INTERVAL '10 minutes') >= 10 THEN
    RETURN FALSE;
  END IF;
  INSERT INTO auth_attempts (room_id) VALUES (v_id);
  SELECT password_hash, TRUE INTO v_hash, v_found FROM rooms WHERE id = v_id;
  IF v_found IS NOT TRUE THEN RETURN FALSE; END IF;
  IF v_hash IS NOT NULL AND (p_password IS NULL OR crypt(p_password, v_hash) != v_hash) THEN RETURN FALSE; END IF;
  INSERT INTO room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN TRUE;
END; $$;

CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id TEXT, p_recovery_phrase TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE v_hash TEXT; v_old_admin UUID; v_id TEXT; v_found BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  v_id := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  IF (SELECT COUNT(*) FROM auth_attempts WHERE room_id = v_id AND attempted_at > NOW() - INTERVAL '10 minutes') >= 10 THEN
    RETURN FALSE;
  END IF;
  INSERT INTO auth_attempts (room_id) VALUES (v_id);
  SELECT admin_recovery_hash, admin_user_id, TRUE INTO v_hash, v_old_admin, v_found FROM rooms WHERE id = v_id;
  IF v_found IS NOT TRUE OR v_hash IS NULL THEN RETURN FALSE; END IF;
  IF crypt(p_recovery_phrase, v_hash) != v_hash THEN RETURN FALSE; END IF;
  UPDATE rooms SET admin_user_id = auth.uid() WHERE id = v_id;
  DELETE FROM room_members WHERE room_id = v_id AND user_id = v_old_admin;
  INSERT INTO room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN TRUE;
END; $$;

REVOKE EXECUTE ON FUNCTION public.create_room(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.join_room(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reclaim_admin(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_room(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_room(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_admin(TEXT, TEXT) TO authenticated;
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.rooms ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS admin_user_id UUID;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS admin_recovery_hash TEXT;

CREATE TABLE IF NOT EXISTS public.room_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id TEXT NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, user_id)
);
ALTER TABLE public.room_members ADD COLUMN IF NOT EXISTS last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.auth_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id TEXT NOT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.auth_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auth_attempts FROM anon, authenticated;
GRANT ALL ON public.auth_attempts TO service_role;

ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT policyname, tablename FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN ('rooms','room_members','messages')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
  FOR r IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'storage' AND tablename = 'objects'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', r.policyname);
  END LOOP;
END $$;

CREATE POLICY "rooms_select_members_or_admin" ON public.rooms FOR SELECT TO authenticated
  USING (admin_user_id = auth.uid() OR id IN (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "rooms_delete_admin_only" ON public.rooms FOR DELETE TO authenticated
  USING (admin_user_id = auth.uid());

REVOKE ALL ON public.rooms FROM anon;
REVOKE SELECT ON public.rooms FROM authenticated;
GRANT SELECT (id, name, admin_user_id, created_by, created_at) ON public.rooms TO authenticated;
GRANT DELETE ON public.rooms TO authenticated;
GRANT ALL ON public.rooms TO service_role;

CREATE POLICY "room_members_select_same_room" ON public.room_members FOR SELECT TO authenticated
  USING (room_id IN (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "room_members_update_own_last_read" ON public.room_members FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

REVOKE ALL ON public.room_members FROM anon, authenticated;
GRANT SELECT ON public.room_members TO authenticated;
GRANT UPDATE (last_read_at) ON public.room_members TO authenticated;
GRANT ALL ON public.room_members TO service_role;

CREATE POLICY "messages_select_members" ON public.messages FOR SELECT TO authenticated
  USING (room_id IN (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "messages_insert_members" ON public.messages FOR INSERT TO authenticated
  WITH CHECK (room_id IN (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "messages_delete_admin_only" ON public.messages FOR DELETE TO authenticated
  USING (room_id IN (SELECT id FROM public.rooms WHERE admin_user_id = auth.uid()));

REVOKE ALL ON public.messages FROM anon;
GRANT SELECT, INSERT, DELETE ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;

CREATE POLICY "Members read chat media" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-media' AND (storage.foldername(name))[1] IN
    (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "Members upload chat media" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-media' AND (storage.foldername(name))[1] IN
    (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "Admin delete chat media" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'chat-media' AND (storage.foldername(name))[1] IN
    (SELECT id FROM public.rooms WHERE admin_user_id = auth.uid()));

DROP FUNCTION IF EXISTS public.create_room(TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_room(p_name TEXT, p_password TEXT, p_recovery_phrase TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE v_room_id TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RAISE EXCEPTION 'Recovery phrase must be at least 8 characters';
  END IF;
  v_room_id := lower(regexp_replace(p_name, '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(gen_random_uuid()::text, 1, 6);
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
DECLARE v_hash TEXT; v_found BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF (SELECT COUNT(*) FROM auth_attempts WHERE room_id = p_room_id AND attempted_at > NOW() - INTERVAL '10 minutes') >= 10 THEN
    RETURN FALSE;
  END IF;
  INSERT INTO auth_attempts (room_id) VALUES (p_room_id);
  SELECT password_hash, TRUE INTO v_hash, v_found FROM rooms WHERE id = p_room_id;
  IF v_found IS NOT TRUE THEN RETURN FALSE; END IF;
  IF v_hash IS NOT NULL AND (p_password IS NULL OR crypt(p_password, v_hash) != v_hash) THEN RETURN FALSE; END IF;
  INSERT INTO room_members (room_id, user_id) VALUES (p_room_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN TRUE;
END; $$;

CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id TEXT, p_recovery_phrase TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE v_hash TEXT; v_old_admin UUID; v_found BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF (SELECT COUNT(*) FROM auth_attempts WHERE room_id = p_room_id AND attempted_at > NOW() - INTERVAL '10 minutes') >= 10 THEN
    RETURN FALSE;
  END IF;
  INSERT INTO auth_attempts (room_id) VALUES (p_room_id);
  SELECT admin_recovery_hash, admin_user_id, TRUE INTO v_hash, v_old_admin, v_found FROM rooms WHERE id = p_room_id;
  IF v_found IS NOT TRUE OR v_hash IS NULL THEN RETURN FALSE; END IF;
  IF crypt(p_recovery_phrase, v_hash) != v_hash THEN RETURN FALSE; END IF;
  UPDATE rooms SET admin_user_id = auth.uid() WHERE id = p_room_id;
  DELETE FROM room_members WHERE room_id = p_room_id AND user_id = v_old_admin;
  INSERT INTO room_members (room_id, user_id) VALUES (p_room_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN TRUE;
END; $$;

REVOKE EXECUTE ON FUNCTION public.create_room(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.join_room(TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.reclaim_admin(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_room(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_room(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_admin(TEXT, TEXT) TO authenticated;
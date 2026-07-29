CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;

ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS admin_user_id UUID;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE public.rooms ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE IF NOT EXISTS public.room_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id TEXT NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(room_id, user_id)
);
CREATE INDEX IF NOT EXISTS room_members_user_idx ON public.room_members (user_id);

GRANT SELECT ON public.rooms TO authenticated;
GRANT DELETE ON public.rooms TO authenticated;
GRANT ALL ON public.rooms TO service_role;
GRANT SELECT ON public.room_members TO authenticated;
GRANT ALL ON public.room_members TO service_role;
GRANT SELECT, INSERT, DELETE ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;
REVOKE ALL ON public.messages FROM anon;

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
END $$;

CREATE POLICY "rooms_select_members_or_admin" ON public.rooms FOR SELECT TO authenticated
  USING (admin_user_id = auth.uid() OR id IN (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "rooms_delete_admin_only" ON public.rooms FOR DELETE TO authenticated
  USING (admin_user_id = auth.uid());

CREATE POLICY "room_members_select_own" ON public.room_members FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "messages_select_members" ON public.messages FOR SELECT TO authenticated
  USING (room_id IN (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "messages_insert_members" ON public.messages FOR INSERT TO authenticated
  WITH CHECK (room_id IN (SELECT room_id FROM public.room_members WHERE user_id = auth.uid()));

CREATE POLICY "messages_delete_admin_only" ON public.messages FOR DELETE TO authenticated
  USING (room_id IN (SELECT id FROM public.rooms WHERE admin_user_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.create_room(p_name TEXT, p_password TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_room_id TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_name IS NULL OR btrim(p_name) = '' THEN RAISE EXCEPTION 'Room name required'; END IF;
  v_room_id := trim(both '-' from lower(regexp_replace(p_name, '[^a-zA-Z0-9]+', '-', 'g'))) || '-' || substr(gen_random_uuid()::text, 1, 6);
  INSERT INTO public.rooms (id, name, password_hash, admin_user_id, created_by)
  VALUES (
    v_room_id, p_name,
    CASE WHEN p_password IS NULL OR p_password = '' THEN NULL ELSE crypt(p_password, gen_salt('bf')) END,
    auth.uid(), auth.uid()::text
  );
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_room_id, auth.uid());
  RETURN v_room_id;
END; $$;

CREATE OR REPLACE FUNCTION public.join_room(p_room_id TEXT, p_password TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_hash TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RETURN FALSE; END IF;
  SELECT password_hash INTO v_hash FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF v_hash IS NOT NULL AND (p_password IS NULL OR crypt(p_password, v_hash) <> v_hash) THEN
    RETURN FALSE;
  END IF;
  INSERT INTO public.room_members (room_id, user_id) VALUES (p_room_id, auth.uid())
    ON CONFLICT DO NOTHING;
  RETURN TRUE;
END; $$;

REVOKE ALL ON FUNCTION public.create_room(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_room(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_room(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_room(TEXT, TEXT) TO authenticated;

UPDATE public.rooms SET name = COALESCE(name, id);
UPDATE public.rooms SET password_hash = crypt('secret123', gen_salt('bf'))
  WHERE id = 'default-room' AND password_hash = 'secret123';

DROP POLICY IF EXISTS "Public read chat media" ON storage.objects;
DROP POLICY IF EXISTS "Public upload chat media" ON storage.objects;
CREATE POLICY "Members read chat media" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'chat-media');
CREATE POLICY "Members upload chat media" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'chat-media');
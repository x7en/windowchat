
CREATE TABLE IF NOT EXISTS public.profiles (
  user_id UUID PRIMARY KEY,
  display_name TEXT,
  bio TEXT,
  avatar_path TEXT,
  user_tag TEXT UNIQUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

GRANT SELECT, INSERT ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (display_name, bio, avatar_path, updated_at) ON public.profiles TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- SECURITY DEFINER helper: avoids RLS recursion through room_members.
CREATE OR REPLACE FUNCTION public.shares_room_with(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user_id = auth.uid() OR EXISTS (
    SELECT 1 FROM room_members rm1
    JOIN room_members rm2 ON rm1.room_id = rm2.room_id
    WHERE rm1.user_id = auth.uid() AND rm2.user_id = _user_id
  );
$$;
REVOKE ALL ON FUNCTION public.shares_room_with(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shares_room_with(uuid) TO authenticated;

DROP POLICY IF EXISTS "profiles_select_roommates" ON public.profiles;
CREATE POLICY "profiles_select_roommates" ON public.profiles FOR SELECT TO authenticated
  USING (public.shares_room_with(user_id));

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.assign_user_tag()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_tag TEXT;
BEGIN
  LOOP
    v_tag := '#' || lpad(floor(random() * 10000)::TEXT, 4, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM profiles WHERE user_tag = v_tag);
  END LOOP;
  NEW.user_tag := v_tag;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS set_user_tag ON public.profiles;
CREATE TRIGGER set_user_tag BEFORE INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.assign_user_tag();

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS sender_user_id UUID;

-- Avatars live under avatars/{user_id}/ in the shared chat-media bucket.
DROP POLICY IF EXISTS "Roommates read avatars" ON storage.objects;
CREATE POLICY "Roommates read avatars" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-media' AND (storage.foldername(name))[1] = 'avatars'
    AND public.shares_room_with(((storage.foldername(name))[2])::uuid));

DROP POLICY IF EXISTS "Own avatar upload" ON storage.objects;
CREATE POLICY "Own avatar upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-media' AND (storage.foldername(name))[1] = 'avatars'
    AND (storage.foldername(name))[2] = auth.uid()::text);

DROP POLICY IF EXISTS "Own avatar update" ON storage.objects;
CREATE POLICY "Own avatar update" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'chat-media' AND (storage.foldername(name))[1] = 'avatars'
    AND (storage.foldername(name))[2] = auth.uid()::text)
  WITH CHECK (bucket_id = 'chat-media' AND (storage.foldername(name))[1] = 'avatars'
    AND (storage.foldername(name))[2] = auth.uid()::text);

CREATE OR REPLACE FUNCTION public.create_room(p_name text, p_password text, p_recovery_phrase text, p_encryption_enabled boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE v_room_id TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RAISE EXCEPTION 'Recovery phrase must be at least 8 characters';
  END IF;
  v_room_id := lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g'));
  v_room_id := trim(both '-' from v_room_id);
  IF v_room_id = '' THEN RAISE EXCEPTION 'Room name must contain at least one letter or number'; END IF;
  IF v_room_id IN ('avatars', 'admin') THEN RAISE EXCEPTION 'That name is reserved'; END IF;
  IF EXISTS (SELECT 1 FROM rooms WHERE id = v_room_id) THEN
    RAISE EXCEPTION 'That room name is taken — try another';
  END IF;
  INSERT INTO rooms (id, name, password_hash, admin_user_id, created_by, admin_recovery_hash, encryption_enabled, was_ever_encrypted)
  VALUES (v_room_id, p_name,
    CASE WHEN p_password IS NULL OR p_password = '' THEN NULL ELSE crypt(p_password, gen_salt('bf')) END,
    auth.uid(), auth.uid()::text, crypt(p_recovery_phrase, gen_salt('bf')), p_encryption_enabled, p_encryption_enabled);
  INSERT INTO room_members (room_id, user_id) VALUES (v_room_id, auth.uid());
  RETURN v_room_id;
END; $function$;

ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS encryption_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS was_ever_encrypted BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS media_encrypted BOOLEAN;

DROP VIEW IF EXISTS public.rooms_public;
CREATE VIEW public.rooms_public WITH (security_invoker = true) AS
  SELECT id, name, admin_user_id, created_by, created_at, is_site_admin, encryption_enabled, was_ever_encrypted
  FROM public.rooms;
REVOKE ALL ON public.rooms_public FROM PUBLIC, anon;
GRANT SELECT ON public.rooms_public TO authenticated;

DROP FUNCTION IF EXISTS public.create_room(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_room(p_name TEXT, p_password TEXT, p_recovery_phrase TEXT, p_encryption_enabled BOOLEAN DEFAULT TRUE)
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
  INSERT INTO rooms (id, name, password_hash, admin_user_id, created_by, admin_recovery_hash, encryption_enabled, was_ever_encrypted)
  VALUES (v_room_id, p_name,
    CASE WHEN p_password IS NULL OR p_password = '' THEN NULL ELSE crypt(p_password, gen_salt('bf')) END,
    auth.uid(), auth.uid()::text, crypt(p_recovery_phrase, gen_salt('bf')), p_encryption_enabled, p_encryption_enabled);
  INSERT INTO room_members (room_id, user_id) VALUES (v_room_id, auth.uid());
  RETURN v_room_id;
END; $$;
REVOKE EXECUTE ON FUNCTION public.create_room(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_room(TEXT, TEXT, TEXT, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_room_encryption(p_room_id TEXT, p_enabled BOOLEAN)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF NOT EXISTS (SELECT 1 FROM rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN FALSE;
  END IF;
  UPDATE rooms SET encryption_enabled = p_enabled, was_ever_encrypted = was_ever_encrypted OR p_enabled WHERE id = p_room_id;
  RETURN TRUE;
END; $$;
REVOKE EXECUTE ON FUNCTION public.set_room_encryption(TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_room_encryption(TEXT, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.change_room_password(p_room_id TEXT, p_new_password TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF NOT EXISTS (SELECT 1 FROM rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN FALSE;
  END IF;
  UPDATE rooms SET password_hash =
    CASE WHEN p_new_password IS NULL OR p_new_password = '' THEN NULL
         ELSE crypt(p_new_password, gen_salt('bf')) END
  WHERE id = p_room_id;
  RETURN TRUE;
END; $$;
REVOKE EXECUTE ON FUNCTION public.change_room_password(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_room_password(TEXT, TEXT) TO authenticated;
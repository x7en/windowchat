-- Separate Room ID from Room Name.
-- create_room now accepts an optional p_room_id parameter. If provided,
-- it is used as the room's ID (slugified); otherwise the ID is derived
-- from the name as before (backward compatible).
-- The room NAME (p_name) is stored as the display name only.

DROP FUNCTION IF EXISTS public.create_room(text, text, text, boolean);
CREATE FUNCTION public.create_room(p_name text, p_password text, p_recovery_phrase text,
  p_encryption_enabled boolean DEFAULT true, p_room_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_raw text := COALESCE(NULLIF(trim(p_room_id), ''), trim(p_name));
  v_id text := trim(both '-' from lower(regexp_replace(trim(v_raw), '[^a-zA-Z0-9]+', '-', 'g')));
  v_code text;
  attempt integer;
  i integer;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RAISE EXCEPTION 'Recovery phrase must be at least 8 characters';
  END IF;
  IF v_id IS NULL OR v_id IN ('', 'admin', 'avatars') OR length(v_id) > 200 THEN
    RAISE EXCEPTION 'Invalid or reserved room name';
  END IF;

  -- Generate a unique 8-char room code.
  FOR attempt IN 1..100 LOOP
    v_code := '';
    FOR i IN 1..8 LOOP
      v_code := v_code || substring(alphabet FROM floor(random() * 32)::int + 1 FOR 1);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE room_code = v_code) THEN
      EXIT;
    END IF;
  END LOOP;

  INSERT INTO public.rooms (id, name, room_code, admin_user_id, created_by, password_hash,
                            admin_recovery_hash, encryption_enabled, was_ever_encrypted)
  VALUES (v_id, trim(p_name), v_code, auth.uid(), auth.uid()::text,
          extensions.crypt(nullif(p_password, ''), extensions.gen_salt('bf')),
          extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf')),
          p_encryption_enabled, p_encryption_enabled);
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid());
  RETURN jsonb_build_object('id', v_id, 'room_code', v_code);
END;
$$;

-- Re-grant execute (DROP/CREATE drops grants).
GRANT EXECUTE ON FUNCTION public.create_room(text, text, text, boolean, text) TO anon, authenticated;

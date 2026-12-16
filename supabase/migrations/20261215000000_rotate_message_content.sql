-- Key rotation: lets the room admin rewrite message content and media_path
-- in bulk so history can be re-encrypted under a new AES key. The actual
-- re-encryption happens client-side (the server never holds the key); this
-- function just persists the new ciphertext/paths, checking admin ownership.
BEGIN;

CREATE FUNCTION public.rotate_message_content(p_room_id text, p_updates jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_count integer := 0;
  v_update jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN 0;
  END IF;
  FOR v_update IN SELECT * FROM jsonb_array_elements(p_updates) LOOP
    UPDATE public.messages
      SET content = CASE WHEN v_update ? 'content' THEN v_update->>'content' ELSE content END,
          media_path = CASE WHEN v_update ? 'media_path' THEN v_update->>'media_path' ELSE media_path END
      WHERE id = (v_update->>'id')::uuid
        AND room_id = p_room_id;
    IF FOUND THEN v_count := v_count + 1; END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.rotate_message_content(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_message_content(text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

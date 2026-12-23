-- verify_room_password: checks if a password is correct for a room.
-- Resolves by room_code first, then falls back to internal id.
-- Returns true if the password matches (or room has no password).
-- Does NOT add the caller as a member or record auth attempts — it's a
-- lightweight check used by the invite flow to verify the admin knows
-- the password before generating an invite with the encryption key.

CREATE OR REPLACE FUNCTION public.verify_room_password(p_room_id text, p_password text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actual_id text;
  v_hash text;
BEGIN
  -- Try room_code first (room_code is the user-facing Room ID).
  v_actual_id := public.resolve_room_by_code(p_room_id);
  IF v_actual_id IS NULL THEN
    -- Fall back to internal id.
    v_actual_id := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  END IF;

  SELECT password_hash INTO v_hash FROM public.rooms WHERE id = v_actual_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- No password set = any password is "correct" (open room).
  IF v_hash IS NULL THEN
    RETURN true;
  END IF;

  RETURN extensions.crypt(p_password, v_hash) = v_hash;
END;
$$;
GRANT EXECUTE ON FUNCTION public.verify_room_password(text, text) TO authenticated;

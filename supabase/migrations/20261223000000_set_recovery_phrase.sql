-- Add set_room_recovery_phrase so an admin can set or update the recovery
-- phrase. This is needed because the recovery phrase is stored as a bcrypt
-- hash and cannot be recovered if lost. The admin (verified by
-- admin_user_id = auth.uid()) can set a new one.
--
-- Security: same level as change_room_password — requires the caller to be
-- the room's admin. No TOTP check is needed because the admin is already
-- authenticated as the room owner.

BEGIN;

CREATE OR REPLACE FUNCTION public.set_room_recovery_phrase(p_room_id text, p_recovery_phrase text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET admin_recovery_hash = extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf'))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.set_room_recovery_phrase(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_room_recovery_phrase(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

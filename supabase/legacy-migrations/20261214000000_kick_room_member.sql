-- Admin member management: allow a room admin to remove a member.
-- Membership rows have no DELETE grant for the client role, so this runs
-- server-side as SECURITY DEFINER and re-checks admin ownership itself.
BEGIN;

CREATE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  -- Only the room's admin may kick.
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- An admin cannot kick themselves (would orphan the room).
  IF p_user_id = auth.uid() THEN RETURN false; END IF;
  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.kick_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kick_room_member(text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

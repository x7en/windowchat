ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS is_site_admin BOOLEAN NOT NULL DEFAULT FALSE;

DROP VIEW IF EXISTS public.rooms_public;
CREATE VIEW public.rooms_public WITH (security_invoker = true) AS
  SELECT id, name, admin_user_id, created_by, created_at, is_site_admin FROM public.rooms;
REVOKE ALL ON public.rooms_public FROM anon;
GRANT SELECT ON public.rooms_public TO authenticated;

CREATE OR REPLACE FUNCTION public.is_site_admin_user(p_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, extensions AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.room_members rm JOIN public.rooms r ON r.id = rm.room_id
    WHERE rm.user_id = p_user_id AND r.is_site_admin = true
  );
$$;
REVOKE EXECUTE ON FUNCTION public.is_site_admin_user(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_site_admin_user(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_list_rooms()
RETURNS TABLE(room_id TEXT, room_name TEXT, member_count BIGINT, message_count BIGINT, last_activity TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
BEGIN
  IF NOT public.is_site_admin_user() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  RETURN QUERY
    SELECT r.id, r.name,
      (SELECT COUNT(*) FROM public.room_members WHERE room_id = r.id),
      (SELECT COUNT(*) FROM public.messages WHERE room_id = r.id),
      (SELECT MAX(created_at) FROM public.messages WHERE room_id = r.id)
    FROM public.rooms r WHERE r.is_site_admin IS NOT TRUE
    ORDER BY 5 ASC NULLS FIRST;
END; $$;
REVOKE EXECUTE ON FUNCTION public.site_admin_list_rooms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_list_rooms() TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_delete_room(p_room_id TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
BEGIN
  IF NOT public.is_site_admin_user() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  DELETE FROM public.rooms WHERE id = p_room_id AND is_site_admin IS NOT TRUE;
  RETURN FOUND;
END; $$;
REVOKE EXECUTE ON FUNCTION public.site_admin_delete_room(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_delete_room(TEXT) TO authenticated;
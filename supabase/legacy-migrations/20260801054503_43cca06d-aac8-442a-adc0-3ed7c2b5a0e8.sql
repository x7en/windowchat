REVOKE EXECUTE ON FUNCTION public.is_room_member(text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.is_room_admin(text) FROM anon;

REVOKE ALL ON public.rooms_public FROM anon;
REVOKE ALL ON public.rooms_public FROM authenticated;
GRANT SELECT ON public.rooms_public TO authenticated;
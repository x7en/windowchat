CREATE OR REPLACE FUNCTION public.is_room_member(p_room_id TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = auth.uid());
$$;

REVOKE EXECUTE ON FUNCTION public.is_room_member(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_room_member(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.is_room_admin(p_room_id TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid());
$$;

REVOKE EXECUTE ON FUNCTION public.is_room_admin(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_room_admin(TEXT) TO authenticated;

DROP POLICY IF EXISTS "room_members_select_same_room" ON public.room_members;
CREATE POLICY "room_members_select_same_room" ON public.room_members FOR SELECT TO authenticated
  USING (public.is_room_member(room_id));

DROP POLICY IF EXISTS "rooms_select_members_or_admin" ON public.rooms;
CREATE POLICY "rooms_select_members_or_admin" ON public.rooms FOR SELECT TO authenticated
  USING (admin_user_id = auth.uid() OR public.is_room_member(id));

DROP POLICY IF EXISTS "messages_select_members" ON public.messages;
CREATE POLICY "messages_select_members" ON public.messages FOR SELECT TO authenticated
  USING (public.is_room_member(room_id));

DROP POLICY IF EXISTS "messages_insert_members" ON public.messages;
CREATE POLICY "messages_insert_members" ON public.messages FOR INSERT TO authenticated
  WITH CHECK (public.is_room_member(room_id));

DROP POLICY IF EXISTS "messages_delete_admin_only" ON public.messages;
CREATE POLICY "messages_delete_admin_only" ON public.messages FOR DELETE TO authenticated
  USING (public.is_room_admin(room_id));

DROP POLICY IF EXISTS "Members read chat media" ON storage.objects;
CREATE POLICY "Members read chat media" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-media' AND public.is_room_member((storage.foldername(name))[1]));

DROP POLICY IF EXISTS "Members upload chat media" ON storage.objects;
CREATE POLICY "Members upload chat media" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-media' AND public.is_room_member((storage.foldername(name))[1]));

DROP POLICY IF EXISTS "Admin delete chat media" ON storage.objects;
CREATE POLICY "Admin delete chat media" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'chat-media' AND public.is_room_admin((storage.foldername(name))[1]));
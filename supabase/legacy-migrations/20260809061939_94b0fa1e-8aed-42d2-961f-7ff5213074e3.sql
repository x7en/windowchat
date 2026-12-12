CREATE OR REPLACE FUNCTION public.site_admin_list_rooms()
 RETURNS TABLE(room_id text, room_name text, member_count bigint, message_count bigint, last_activity timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  IF NOT public.is_site_admin_user() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  RETURN QUERY
    SELECT r.id, r.name,
      (SELECT COUNT(*) FROM public.room_members rm WHERE rm.room_id = r.id),
      (SELECT COUNT(*) FROM public.messages m WHERE m.room_id = r.id),
      (SELECT MAX(m2.created_at) FROM public.messages m2 WHERE m2.room_id = r.id)
    FROM public.rooms r WHERE r.is_site_admin IS NOT TRUE
    ORDER BY 5 ASC NULLS FIRST;
END; $function$;
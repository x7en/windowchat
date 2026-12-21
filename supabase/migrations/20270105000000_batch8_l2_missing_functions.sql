-- L-2: Commit the 7 site_admin metrics functions that exist on the live
-- database but in no migration. These were created manually via the
-- Supabase SQL editor. This migration is idempotent (CREATE OR REPLACE)
-- so it is safe to apply to the live DB (which already has them) and
-- to fresh installs (which do not).
--
-- All functions are SECURITY DEFINER, check is_site_admin_user(), and
-- are granted to authenticated only. They return infrastructure numbers
-- for the POLARIS dashboard metrics panel.

BEGIN;

CREATE OR REPLACE FUNCTION public.site_admin_db_size()
RETURNS TABLE(bytes bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
  if not public.is_site_admin_user() then raise exception 'Not authorized'; end if;
  return query select pg_database_size(current_database());
end;
$$;
REVOKE ALL ON FUNCTION public.site_admin_db_size() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_db_size() TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_connections()
RETURNS TABLE(connections bigint, max_connections bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
  if not public.is_site_admin_user() then raise exception 'Not authorized'; end if;
  return query
    select (select count(*) from pg_stat_activity where datname = current_database()),
           (select setting::bigint from pg_settings where name = 'max_connections');
end;
$$;
REVOKE ALL ON FUNCTION public.site_admin_connections() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_connections() TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_stats()
RETURNS TABLE(cache_hit_pct text, commits text, uptime_hours text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
  if not public.is_site_admin_user() then raise exception 'Not authorized'; end if;
  return query
    select coalesce(round(100.0 * sum(s.blks_hit) / nullif(sum(s.blks_hit) + sum(s.blks_read), 0), 2), 0)::text,
           coalesce(sum(s.xact_commit), 0)::text,
           coalesce(extract(epoch from now() - pg_postmaster_start_time()) / 3600, 0)::text
    from pg_stat_database s where s.datname = current_database();
end;
$$;
REVOKE ALL ON FUNCTION public.site_admin_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_stats() TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_storage_by_room()
RETURNS TABLE(room_id text, file_count bigint, bytes bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
  if not public.is_site_admin_user() then raise exception 'Not authorized'; end if;
  return query
    select m.room_id::text,
           count(o.id)::bigint,
           coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)::bigint
    from public.messages m
    join storage.objects o
      on o.bucket_id = 'chat-media'
     and o.name = m.media_path
    where m.media_path is not null
    group by m.room_id::text;
end;
$$;
REVOKE ALL ON FUNCTION public.site_admin_storage_by_room() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_storage_by_room() TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_avatar_usage()
RETURNS TABLE(file_count bigint, bytes bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
  if not public.is_site_admin_user() then raise exception 'Not authorized'; end if;
  return query
    select count(o.id)::bigint,
           coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)::bigint
    from storage.objects o
    where o.bucket_id = 'chat-media' and o.name like 'avatars/%';
end;
$$;
REVOKE ALL ON FUNCTION public.site_admin_avatar_usage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_avatar_usage() TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_unattributed_usage()
RETURNS TABLE(file_count bigint, bytes bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
  if not public.is_site_admin_user() then raise exception 'Not authorized'; end if;
  return query
    select count(o.id)::bigint,
           coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)::bigint
    from storage.objects o
    where o.bucket_id = 'chat-media'
      and o.name not like 'avatars/%'
      and not exists (select 1 from public.messages m where m.media_path = o.name);
end;
$$;
REVOKE ALL ON FUNCTION public.site_admin_unattributed_usage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_unattributed_usage() TO authenticated;

CREATE OR REPLACE FUNCTION public.site_admin_object_count()
RETURNS TABLE(objects bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
  if not public.is_site_admin_user() then raise exception 'Not authorized'; end if;
  return query select count(*)::bigint from storage.objects where bucket_id = 'chat-media';
end;
$$;
REVOKE ALL ON FUNCTION public.site_admin_object_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_object_count() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

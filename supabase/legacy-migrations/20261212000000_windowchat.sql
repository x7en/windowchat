-- WindowChat baseline for a NEW Supabase project (PostgreSQL 15+).
-- Run after Supabase has initialized Auth, Storage and the API roles.
-- This creates an empty installation. It is not a reset or an upgrade.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.rooms') IS NOT NULL
     OR to_regclass('public.room_members') IS NOT NULL
     OR to_regclass('public.messages') IS NOT NULL
     OR to_regclass('public.profiles') IS NOT NULL
     OR to_regclass('public.auth_attempts') IS NOT NULL
     OR EXISTS (SELECT 1 FROM auth.users)
     OR EXISTS (SELECT 1 FROM storage.buckets)
     OR EXISTS (SELECT 1 FROM storage.objects) THEN
    RAISE EXCEPTION 'WindowChat requires a fresh project. Existing tables, users or storage found; nothing was reset.';
  END IF;
END;
$$;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

DO $$
BEGIN
  IF to_regprocedure('extensions.crypt(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Expected Supabase pgcrypto in the extensions schema';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass) THEN
    RAISE EXCEPTION 'Supabase Storage must have RLS enabled';
  END IF;
END;
$$;

CREATE TABLE public.rooms (
  id text PRIMARY KEY,
  name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  admin_user_id uuid,
  password_hash text,
  admin_recovery_hash text,
  encryption_enabled boolean NOT NULL DEFAULT true,
  was_ever_encrypted boolean NOT NULL DEFAULT true,
  is_site_admin boolean NOT NULL DEFAULT false,
  CHECK (NOT is_site_admin OR password_hash IS NOT NULL)
);

CREATE TABLE public.room_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  last_read_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, user_id)
);
CREATE INDEX room_members_user_idx ON public.room_members (user_id);

CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  sender_name text NOT NULL,
  sender_user_id uuid,
  content text,
  media_path text,
  media_type text NOT NULL DEFAULT 'text' CHECK (media_type IN ('text','image','video','document','audio')),
  media_encrypted boolean,
  file_name text,
  file_size integer,
  duration_seconds integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_room_created_idx ON public.messages (room_id, created_at);

CREATE TABLE public.profiles (
  user_id uuid PRIMARY KEY,
  display_name text,
  bio text,
  avatar_path text,
  user_tag text UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.auth_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_attempts_room_time_idx ON public.auth_attempts (room_id, attempted_at);

ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_attempts ENABLE ROW LEVEL SECURITY;

CREATE VIEW public.rooms_public WITH (security_invoker = true) AS
  SELECT id, name, admin_user_id, created_by, created_at, is_site_admin,
         encryption_enabled, was_ever_encrypted FROM public.rooms;

-- Set explicit grants, regardless of the Supabase installation's default privileges.
-- Anonymous sign-ins use the authenticated role, not the unauthenticated anon role.
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
REVOKE ALL ON public.rooms, public.rooms_public, public.room_members, public.messages,
  public.profiles, public.auth_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rooms, public.room_members, public.messages, public.profiles,
  public.auth_attempts TO service_role;
GRANT SELECT (id, name, admin_user_id, created_by, created_at, is_site_admin,
  encryption_enabled, was_ever_encrypted) ON public.rooms TO authenticated;
GRANT SELECT ON public.rooms_public TO authenticated, service_role;
GRANT SELECT, UPDATE (last_read_at) ON public.room_members TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT SELECT, INSERT, UPDATE (display_name, bio, avatar_path, updated_at) ON public.profiles TO authenticated;

-- Membership predicates run as the function owner to avoid recursive RLS checks.
CREATE FUNCTION public.is_room_member(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = auth.uid());
$$;

CREATE FUNCTION public.is_room_admin(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid());
$$;

CREATE FUNCTION public.shares_room_with(_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT _user_id = auth.uid() OR EXISTS (
    SELECT 1 FROM public.room_members me JOIN public.room_members other USING (room_id)
    WHERE me.user_id = auth.uid() AND other.user_id = _user_id
  );
$$;

CREATE POLICY rooms_select_members_or_admin ON public.rooms FOR SELECT TO authenticated
  USING (admin_user_id = auth.uid() OR public.is_room_member(id));
CREATE POLICY room_members_select_same_room ON public.room_members FOR SELECT TO authenticated
  USING (public.is_room_member(room_id));
CREATE POLICY room_members_update_own_last_read ON public.room_members FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY messages_select_members ON public.messages FOR SELECT TO authenticated
  USING (public.is_room_member(room_id));
CREATE POLICY messages_insert_members ON public.messages FOR INSERT TO authenticated
  WITH CHECK (public.is_room_member(room_id) AND sender_user_id = auth.uid());
CREATE POLICY profiles_select_roommates ON public.profiles FOR SELECT TO authenticated
  USING (public.shares_room_with(user_id));
CREATE POLICY profiles_insert_own ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
-- Room/message deletion is performed by the app server after media cleanup.
-- auth_attempts is only used by the room functions and has no client grants.

CREATE FUNCTION public.assign_user_tag() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  first_tag integer := floor(random() * 10000)::integer;
BEGIN
  FOR i IN 0..9999 LOOP
    NEW.user_tag := '#' || lpad(((first_tag + i) % 10000)::text, 4, '0');
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_tag = NEW.user_tag) THEN
      RETURN NEW;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'No profile tags available';
END;
$$;
REVOKE ALL ON FUNCTION public.assign_user_tag() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER set_user_tag BEFORE INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.assign_user_tag();

CREATE FUNCTION public.create_room(p_name text, p_password text, p_recovery_phrase text,
  p_encryption_enabled boolean DEFAULT true) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g')));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RAISE EXCEPTION 'Recovery phrase must be at least 8 characters';
  END IF;
  IF v_id IS NULL OR v_id IN ('', 'admin', 'avatars') OR length(v_id) > 200 THEN
    RAISE EXCEPTION 'Invalid or reserved room name';
  END IF;
  INSERT INTO public.rooms (id, name, admin_user_id, created_by, password_hash,
                            admin_recovery_hash, encryption_enabled, was_ever_encrypted)
  VALUES (v_id, p_name, auth.uid(), auth.uid()::text,
          extensions.crypt(nullif(p_password, ''), extensions.gen_salt('bf')),
          extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf')),
          p_encryption_enabled, p_encryption_enabled);
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid());
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.join_room(p_room_id text, p_password text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;
  IF (SELECT count(*) FROM public.auth_attempts WHERE room_id = v_id
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN RETURN false; END IF;
  INSERT INTO public.auth_attempts (room_id) VALUES (v_id);
  SELECT password_hash INTO v_hash FROM public.rooms WHERE id = v_id;
  IF NOT FOUND OR (v_hash IS NOT NULL AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash) THEN
    RETURN false;
  END IF;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

CREATE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;
  IF (SELECT count(*) FROM public.auth_attempts WHERE room_id = v_id
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN RETURN false; END IF;
  INSERT INTO public.auth_attempts (room_id) VALUES (v_id);
  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin FROM public.rooms WHERE id = v_id FOR UPDATE;
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_id;
  DELETE FROM public.room_members WHERE room_id = v_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

CREATE FUNCTION public.set_room_encryption(p_room_id text, p_enabled boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.rooms SET encryption_enabled = p_enabled,
    was_ever_encrypted = was_ever_encrypted OR p_enabled
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.change_room_password(p_room_id text, p_new_password text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.rooms SET password_hash = extensions.crypt(nullif(p_new_password, ''), extensions.gen_salt('bf'))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- There is deliberately no default site admin. Only the database owner can
-- designate a private, password-protected room for site administration.
CREATE FUNCTION public.is_site_admin_user(p_user_id uuid DEFAULT auth.uid()) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.room_members m JOIN public.rooms r ON r.id = m.room_id
    WHERE m.user_id = p_user_id AND r.is_site_admin
  );
$$;

CREATE FUNCTION public.site_admin_list_rooms()
RETURNS TABLE(room_id text, room_name text, member_count bigint, message_count bigint, last_activity timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin_user() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  RETURN QUERY
    SELECT r.id, r.name,
      (SELECT count(*) FROM public.room_members rm WHERE rm.room_id = r.id),
      (SELECT count(*) FROM public.messages m WHERE m.room_id = r.id),
      (SELECT max(m.created_at) FROM public.messages m WHERE m.room_id = r.id)
    FROM public.rooms r WHERE NOT r.is_site_admin ORDER BY 5 ASC NULLS FIRST;
END;
$$;

CREATE FUNCTION public.site_admin_delete_room(p_room_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin_user() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  DELETE FROM public.rooms WHERE id = p_room_id AND NOT is_site_admin;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.is_room_member(text), public.is_room_admin(text), public.shares_room_with(uuid),
  public.create_room(text, text, text, boolean), public.join_room(text, text), public.reclaim_admin(text, text),
  public.set_room_encryption(text, boolean), public.change_room_password(text, text),
  public.is_site_admin_user(uuid), public.site_admin_list_rooms(), public.site_admin_delete_room(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_room_member(text), public.is_room_admin(text), public.shares_room_with(uuid),
  public.create_room(text, text, text, boolean), public.join_room(text, text), public.reclaim_admin(text, text),
  public.set_room_encryption(text, boolean), public.change_room_password(text, text),
  public.is_site_admin_user(uuid), public.site_admin_list_rooms(), public.site_admin_delete_room(text)
  TO authenticated;

-- 12 MiB leaves room for the encrypted form of a 10 MiB attachment.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('chat-media', 'chat-media', false, 12582912);

CREATE POLICY windowchat_read_files ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-media' AND public.is_room_member((storage.foldername(name))[1]));
CREATE POLICY windowchat_upload_files ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-media' AND public.is_room_member((storage.foldername(name))[1]));
CREATE POLICY windowchat_read_avatars ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-media' AND CASE WHEN (storage.foldername(name))[1] = 'avatars'
    THEN public.shares_room_with(((storage.foldername(name))[2])::uuid) ELSE false END);
CREATE POLICY windowchat_upload_avatars ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-media' AND (storage.foldername(name))[1] = 'avatars'
    AND (storage.foldername(name))[2] = auth.uid()::text);

ALTER TABLE public.messages REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
                 AND schemaname = 'public' AND tablename = 'messages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;

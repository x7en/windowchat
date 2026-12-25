-- ═══════════════════════════════════════════════════════════════════════
-- BASELINE SCHEMA — squashed from 25 migrations (2026-12-12 → 2027-01-05)
-- ═══════════════════════════════════════════════════════════════════════
--
-- This single migration reproduces the full database schema as of the
-- B-4 refactor. It replaces the 25 individual migration files that have
-- been moved to supabase/legacy-migrations/.
--
-- SAFETY: This migration is for FRESH databases (empty DBs) only. Do NOT
-- run it on the live database — it contains CREATE TABLE statements that
-- will fail with "relation already exists" if the objects are already there.
-- To change the live database, add a new dated migration in
-- supabase/migrations/ instead.
--
-- The original migrations are preserved in supabase/legacy-migrations/
-- for audit/history purposes.
--
-- PGlite note: The original security_hardening migration used nested
-- dollar-quoting ($$...$$) that PGlite cannot parse. Its statements are
-- re-issued with distinct dollar-quote tags in the batch6 section below,
-- which works on both PGlite and real Postgres.

-- ═══════════════════════════════════════════════════════════════
-- [1/24] 20261212000000_windowchat.sql
-- ═══════════════════════════════════════════════════════════════

-- WindowChat baseline for a NEW Supabase project (PostgreSQL 15+).
-- Run after Supabase has initialized Auth, Storage and the API roles.
-- This creates an empty installation. It is not a reset or an upgrade.
BEGIN;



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
  created_at timestamptz NOT NULL DEFAULT now(),
  sender_signature text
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
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  method text NOT NULL DEFAULT 'join',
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

-- ═══════════════════════════════════════════════════════════════
-- [2/24] 20261213000000_rate_limiter_fix.sql
-- ═══════════════════════════════════════════════════════════════

-- Migration: fix the rate limiter so it limits the caller, not the room.
--
-- Before: auth_attempts counted per room_id, and the row was inserted BEFORE
-- password verification. Ten legitimate joins locked the room for everyone.
--
-- After: auth_attempts counts per (room_id, user_id). The row is inserted
-- only after a FAILED password check. An attacker locks themselves out,
-- not the room. A successful join inserts nothing.

-- Add a user_id column so the limiter can track who is trying, not just where.
ALTER TABLE public.auth_attempts
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE;

-- Replace the room-only index with one that covers the per-user, per-method lookup.
DROP INDEX IF EXISTS public.auth_attempts_room_time_idx;
DROP INDEX IF EXISTS public.auth_attempts_user_room_time_idx;
CREATE INDEX auth_attempts_user_room_time_idx
  ON public.auth_attempts (user_id, room_id, method, attempted_at);

-- Remove old rows that have no user_id (from the previous scheme).
DELETE FROM public.auth_attempts WHERE user_id IS NULL;

-- join_room: rate-limit per caller, record only failures.
CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  -- Lock out THIS caller, not the room, if they have made too many attempts.
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  SELECT password_hash INTO v_hash FROM public.rooms WHERE id = v_id;

  -- Record the attempt only on a FAILURE — never on success or a missing room.
  IF NOT FOUND OR (v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- reclaim_admin: same fix — per-caller, failures only.
CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
  FROM public.rooms WHERE id = v_id FOR UPDATE;

  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_id;
  DELETE FROM public.room_members WHERE room_id = v_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- Periodic cleanup: remove attempt rows older than 30 minutes. The limiter
-- only looks back 10 minutes, so anything older is dead weight.
CREATE OR REPLACE FUNCTION public.cleanup_auth_attempts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.auth_attempts WHERE attempted_at < now() - interval '30 minutes';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;
GRANT EXECUTE ON FUNCTION public.cleanup_auth_attempts() TO service_role;
REVOKE EXECUTE ON FUNCTION public.cleanup_auth_attempts() FROM PUBLIC;

-- ═══════════════════════════════════════════════════════════════
-- [3/24] 20261214000000_kick_room_member.sql
-- ═══════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════
-- [4/24] 20261215000000_rotate_message_content.sql
-- ═══════════════════════════════════════════════════════════════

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
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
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

-- ═══════════════════════════════════════════════════════════════
-- [5/24] 20261216000000_room_bans_and_kick_update.sql
-- ═══════════════════════════════════════════════════════════════

-- Permanent ban mechanism: kicked members cannot rejoin even with the new
-- password. join_room checks the ban table before password verification.
BEGIN;

CREATE TABLE IF NOT EXISTS public.room_bans (
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  banned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

ALTER TABLE public.room_bans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.room_bans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.room_bans TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.room_bans TO service_role;

-- Only the room admin can see who is banned in their room.
CREATE POLICY bans_select_admin ON public.room_bans FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rooms WHERE id = room_id AND admin_user_id = auth.uid()));

-- kick_room_member now also creates a permanent ban row.
CREATE OR REPLACE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  IF p_user_id = auth.uid() THEN RETURN false; END IF;
  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  INSERT INTO public.room_bans (room_id, user_id) VALUES (p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- join_room rejects banned users before checking the password.
CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_id AND user_id = auth.uid()) THEN
    RETURN false;
  END IF;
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

CREATE FUNCTION public.unban_room_member(p_room_id text, p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  DELETE FROM public.room_bans WHERE room_id = p_room_id AND user_id = p_user_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.unban_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unban_room_member(text, uuid) TO authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
                 AND schemaname = 'public' AND tablename = 'room_bans') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.room_bans;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [6/24] 20261217000000_key_distribution_system.sql
-- ═══════════════════════════════════════════════════════════════

-- Secure recipient-specific key distribution (ECIES) + announcements.
--
-- Announcements are message rows with is_announcement=true; they render as
-- cards in the chat feed. Key packages are per-recipient ECIES-encrypted room
-- keys stored in key_packages, retrievable only by the recipient while they
-- remain a member.
BEGIN;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_announcement boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS announcement_data jsonb;
GRANT SELECT (is_announcement, announcement_data) ON public.messages TO authenticated;

-- Per-user ECDH public key (P-256 SPKI base64). Private key stays in the
-- browser. Used for ECIES: admin encrypts the room key to each recipient.
CREATE TABLE IF NOT EXISTS public.user_public_keys (
  user_id uuid PRIMARY KEY,
  public_key text NOT NULL,
  signing_public_key text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_public_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_public_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT (user_id, public_key, signing_public_key) ON public.user_public_keys TO authenticated;
GRANT INSERT (user_id, public_key, signing_public_key) ON public.user_public_keys TO authenticated;
GRANT UPDATE (public_key, signing_public_key) ON public.user_public_keys TO authenticated;
CREATE POLICY pubkey_select_roommates ON public.user_public_keys FOR SELECT TO authenticated
  USING (public.shares_room_with(user_id));
CREATE POLICY pubkey_insert_own ON public.user_public_keys FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY pubkey_update_own ON public.user_public_keys FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Per-recipient encrypted key packages. Each row is one room key encrypted
-- via ECIES for one recipient. RLS ensures only the recipient (who is still a
-- member) can read their own package.
CREATE TABLE IF NOT EXISTS public.key_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  announcement_id uuid,
  recipient_user_id uuid NOT NULL,
  admin_user_id uuid NOT NULL,
  ephemeral_public_key text NOT NULL,
  encrypted_key text NOT NULL,
  key_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  imported_at timestamptz,
  distribution_signature text,
  UNIQUE (room_id, recipient_user_id, key_version)
);
ALTER TABLE public.key_packages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.key_packages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.key_packages TO authenticated;
GRANT UPDATE (imported_at) ON public.key_packages TO authenticated;
GRANT ALL ON public.key_packages TO service_role;
CREATE POLICY keypkg_select_recipient ON public.key_packages FOR SELECT TO authenticated
  USING (recipient_user_id = auth.uid() AND public.is_room_member(room_id));
CREATE POLICY keypkg_update_imported ON public.key_packages FOR UPDATE TO authenticated
  USING (recipient_user_id = auth.uid()) WITH CHECK (recipient_user_id = auth.uid());

-- Admin-only: creates the announcement message + stores per-recipient packages.
-- Verifies admin ownership and that each recipient is a current member.
CREATE FUNCTION public.distribute_key_packages(
  p_room_id text, p_message text, p_key_version text,
  p_ephemeral_public_key text, p_packages jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_announcement_id uuid;
  v_pkg jsonb;
  v_recipient uuid;
  v_sig text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.messages (room_id, sender_name, content, media_type, is_announcement, announcement_data)
  VALUES (p_room_id, 'System', p_message, 'text', true,
          jsonb_build_object('type', 'key_rotation', 'key_version', p_key_version))
  RETURNING id INTO v_announcement_id;
  FOR v_pkg IN SELECT * FROM jsonb_array_elements(p_packages) LOOP
    v_recipient := (v_pkg->>'recipient_user_id')::uuid;
    v_sig := v_pkg->>'distribution_signature';
    IF EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_recipient) THEN
      INSERT INTO public.key_packages (room_id, announcement_id, recipient_user_id, admin_user_id,
                                        ephemeral_public_key, encrypted_key, key_version, distribution_signature)
      VALUES (p_room_id, v_announcement_id, v_recipient, auth.uid(),
              p_ephemeral_public_key, v_pkg->>'encrypted_key', p_key_version, v_sig)
      ON CONFLICT (room_id, recipient_user_id, key_version) DO UPDATE
        SET ephemeral_public_key = EXCLUDED.ephemeral_public_key,
            encrypted_key = EXCLUDED.encrypted_key,
            distribution_signature = EXCLUDED.distribution_signature,
            imported_at = NULL,
            created_at = now();
    END IF;
  END LOOP;
  RETURN v_announcement_id;
END;
$$;
REVOKE ALL ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) TO authenticated;

-- Admin-only: view import status for each recipient of a given key version.
CREATE FUNCTION public.admin_key_package_status(p_room_id text, p_key_version text)
RETURNS TABLE(recipient_user_id uuid, imported_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT k.recipient_user_id, k.imported_at, k.created_at
    FROM public.key_packages k
    WHERE k.room_id = p_room_id AND k.key_version = p_key_version
    ORDER BY k.created_at;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_key_package_status(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_key_package_status(text, text) TO authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
                 AND schemaname = 'public' AND tablename = 'key_packages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.key_packages;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [7/24] 20261219000000_totp_auth.sql
-- ═══════════════════════════════════════════════════════════════

-- TOTP (Time-based One-Time Password) authentication for room access.
--
-- Adds a second factor to room login: after the password check passes,
-- the user must also provide a 6-digit TOTP code from their authenticator
-- app (Google Authenticator, Authy, 1Password, etc.).
--
-- The TOTP secret is stored as hex in the rooms table. Verification uses
-- pgcrypto's hmac() function — the secret never leaves the database.
--
-- The encryption key is NOT affected. TOTP only gates who can join the
-- room; once joined, the existing E2E encryption works exactly as before.
--
-- RFC 6238 TOTP with a ±1 time-step window (30s steps, 6 digits, SHA-1).

BEGIN;

-- ── 1. Add totp_secret column to rooms ────────────────────────────
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS totp_secret text;

-- Allow authenticated users to check whether a room has TOTP (boolean only,
-- not the secret itself). The column is excluded from the existing SELECT
-- grant on rooms.
GRANT SELECT (totp_secret) ON public.rooms TO authenticated;
-- No UPDATE grant — totp_secret is only set via the SECURITY DEFINER functions.

-- ── 2. TOTP verification (pure SQL, uses pgcrypto hmac) ────────────
-- Returns true if the 6-digit code matches the secret for the current
-- time step (±1 step for clock drift).
CREATE FUNCTION public.verify_totp_code(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;

  -- Sanitize the code: strip non-digits, pad to 6.
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 6, '0');
  IF length(v_code) != 6 THEN RETURN false; END IF;

  v_key := decode(p_secret_hex, 'hex');

  -- Check current time step and ±1 for clock drift.
  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 1000000)::text, 6, '0');
    IF v_otp = v_code THEN RETURN true; END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ── 3. Check if a room has TOTP enabled ────────────────────────────
-- Callable by any authenticated user (for the login UI). Returns boolean
-- only — never the secret.
CREATE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    false
  );
$$;

-- ── 4. Enable TOTP on a room (admin only, verifies code before saving) ─
CREATE FUNCTION public.enable_room_totp(p_room_id text, p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- Verify the code before storing — confirms the admin has correctly
  -- added the secret to their authenticator app.
  IF NOT public.verify_totp_code(p_secret_hex, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = p_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- ── 5. Disable TOTP on a room (admin only, requires current code) ──
CREATE FUNCTION public.disable_room_totp(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  SELECT totp_secret INTO v_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_secret IS NULL THEN RETURN false; END IF;
  IF NOT public.verify_totp_code(v_secret, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- ── 6. Modify join_room to require TOTP if enabled ────────────────
-- Adds p_totp_code parameter (nullable, for backward compatibility).
-- If the room has a TOTP secret, the code must verify or the join fails.
-- A failed TOTP attempt counts toward rate limiting.
CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  -- Banned users cannot rejoin.
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_id AND user_id = auth.uid()) THEN
    RETURN false;
  END IF;

  -- Rate limit: per-caller, 10 failed attempts per 10 minutes.
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  -- Password check + fetch TOTP secret.
  SELECT password_hash, totp_secret INTO v_hash, v_totp
    FROM public.rooms WHERE id = v_id;

  IF NOT FOUND OR (v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  -- TOTP check: if the room has a secret, the code must verify.
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- ── 7. Modify reclaim_admin to require TOTP if enabled ────────────
CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
  old_admin uuid;
BEGIN
  IF auth.uid() IS NULL OR v_id IS NULL THEN RETURN false; END IF;

  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN false;
  END IF;

  SELECT admin_recovery_hash, admin_user_id, totp_secret
    INTO v_hash, old_admin, v_totp
    FROM public.rooms WHERE id = v_id FOR UPDATE;

  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  -- TOTP check: if the room has a secret, the code must verify.
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_id, auth.uid());
    RETURN false;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_id;
  DELETE FROM public.room_members WHERE room_id = v_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

-- ── 8. Grants ──────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION
  public.verify_totp_code(text, text),
  public.room_has_totp(text),
  public.enable_room_totp(text, text, text),
  public.disable_room_totp(text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.verify_totp_code(text, text),
  public.room_has_totp(text),
  public.enable_room_totp(text, text, text),
  public.disable_room_totp(text, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [8/24] 20261220000000_polaris_dual_totp.sql
-- ═══════════════════════════════════════════════════════════════

-- POLARIS dual dynamic authentication: rotating room identity + rotating password.
--
-- Adds a SECOND independent TOTP mechanism alongside the existing password TOTP:
--
--   1. Dynamic Room Identity (8-digit TOTP):
--      The room ID itself includes a rotating suffix. Instead of joining
--      "polaris", the admin joins "polaris-XXXXXXXX" where XXXXXXXX is the
--      current 8-digit code from a separate TOTP secret. This means the room
--      ID changes every 30 seconds — an attacker who doesn't have the
--      identity authenticator can't even name the room to attempt a join.
--
--   2. Dynamic Password (6-digit TOTP, existing):
--      The existing totp_secret column. After the static password check,
--      a 6-digit TOTP code is also required.
--
-- Both mechanisms have separate secrets, separate enrollment, and separate
-- verification. Either can be enabled independently.
--
-- Recovery (reclaim_admin) bypasses BOTH TOTP mechanisms — the recovery
-- phrase is the ultimate safety valve to prevent permanent lockout.
--
-- The encryption key is NOT affected. TOTP only gates who can join.
--
-- RFC 6238 TOTP with a ±1 time-step window (30s steps, SHA-1).
-- Identity TOTP uses 8 digits; password TOTP uses 6 digits.

BEGIN;

-- ── 1. Add identity_totp_secret column to rooms ───────────────────
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS identity_totp_secret text;

-- NOTE: We deliberately do NOT grant SELECT on identity_totp_secret (or
-- totp_secret) to the authenticated role. Both are only accessible via the
-- SECURITY DEFINER functions below. The existing grant on totp_secret is
-- revoked here — it was unnecessary (the SECURITY DEFINER functions don't
-- need the caller to have column privileges) and was a leak (any room member
-- could read another room's TOTP secret through direct table access).
REVOKE SELECT (totp_secret) ON public.rooms FROM authenticated;

-- ── 2. 8-digit TOTP verification (for identity suffix) ────────────
-- Same algorithm as verify_totp_code but % 100000000 for 8 digits.
CREATE FUNCTION public.verify_identity_totp(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;

  -- Sanitize: strip non-digits, pad to 8.
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 8, '0');
  IF length(v_code) != 8 THEN RETURN false; END IF;

  v_key := decode(p_secret_hex, 'hex');

  -- Check current time step and ±1 for clock drift.
  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000000)::text, 8, '0');
    IF v_otp = v_code THEN RETURN true; END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ── 3. Check if a room has identity TOTP enabled ───────────────────
-- Accepts either the base room ID ("polaris") or the full input with
-- suffix ("polaris-12345678"). Returns boolean only — never the secret.
CREATE FUNCTION public.room_has_identity_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match (base name without suffix)
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has an 8-digit suffix — check the base
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{8}$')),
    false
  );
$$;

-- ── 4. Enable identity TOTP on a room (admin only, verifies code) ─
CREATE FUNCTION public.enable_identity_totp(p_room_id text, p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  -- Verify the 8-digit code before storing — confirms the admin has
  -- correctly added the secret to their authenticator app.
  IF NOT public.verify_identity_totp(p_secret_hex, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET identity_totp_secret = p_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- ── 5. Disable / reset identity TOTP (admin only, requires code) ──
CREATE FUNCTION public.disable_identity_totp(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  SELECT identity_totp_secret INTO v_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_secret IS NULL THEN RETURN false; END IF;
  IF NOT public.verify_identity_totp(v_secret, p_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET identity_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;

-- ── 6. Update room_has_totp to handle base + suffix ───────────────
-- If the caller passes "polaris-12345678", check the base "polaris"
-- for password TOTP. This lets the LoginModal show the TOTP code field
-- before the user finishes typing the full room ID.
CREATE OR REPLACE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has an 8-digit suffix — check the base (only if the base
    -- also has identity_totp_secret, confirming this is a dynamic room)
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{8}$')
     AND identity_totp_secret IS NOT NULL),
    false
  );
$$;

-- ── 7. Replace join_room: dynamic identity + dual TOTP ────────────
-- Returns the actual room ID (text) on success, NULL on failure.
-- The return type changes from boolean to text so the client knows which
-- room to store in localStorage (the base ID, not the input with suffix).
-- DROP first because CREATE OR REPLACE cannot change the return type.
DROP FUNCTION IF EXISTS public.join_room(text, text, text);
CREATE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
  v_identity_totp text;
  v_actual_id text;
  v_suffix text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- ── Resolve the actual room ID ──────────────────────────────────
  -- Try exact match first (backward compatible with regular rooms).
  SELECT password_hash, totp_secret, identity_totp_secret
    INTO v_hash, v_totp, v_identity_totp
    FROM public.rooms WHERE id = v_input;

  IF FOUND THEN
    v_actual_id := v_input;
    -- If the room has identity TOTP, the input must include a valid
    -- 8-digit suffix. Since we matched exactly (no suffix), reject.
    IF v_identity_totp IS NOT NULL THEN
      IF (SELECT count(*) FROM public.auth_attempts
          WHERE room_id = v_actual_id AND user_id = auth.uid()
          AND attempted_at > now() - interval '10 minutes') >= 10 THEN
        RETURN NULL;
      END IF;
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  ELSE
    -- Try splitting on a trailing 8-digit suffix (identity-TOTP rooms).
    v_actual_id := substring(v_input from '^(.+)-[0-9]{8}$');
    IF v_actual_id IS NULL THEN
      RETURN NULL;
    END IF;
    v_suffix := substring(v_input from '[0-9]{8}$');
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    -- The base room must have identity TOTP for the suffix to be valid.
    IF v_identity_totp IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;

  -- ── Rate limit: per-caller, per-room, 10 failures / 10 minutes ──
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- ── Banned users cannot rejoin ──────────────────────────────────
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_actual_id AND user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;

  -- ── Verify identity suffix (8-digit TOTP) ───────────────────────
  IF v_identity_totp IS NOT NULL AND v_suffix IS NOT NULL THEN
    IF NOT public.verify_identity_totp(v_identity_totp, v_suffix) THEN
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  END IF;

  -- ── Password check ──────────────────────────────────────────────
  IF v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- ── Password TOTP check (6-digit, existing mechanism) ───────────
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

-- ── 8. Replace reclaim_admin: recovery bypasses BOTH TOTP ─────────
-- Returns the actual room ID (text) on success, NULL on failure.
-- The recovery phrase is the ultimate safety valve — no TOTP codes are
-- required. This prevents permanent lockout if the admin loses their
-- authenticator device.
DROP FUNCTION IF EXISTS public.reclaim_admin(text, text, text);
CREATE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- Try exact match first, then strip an 8-digit suffix (the admin may
  -- enter either "polaris" or "polaris-12345678" for recovery).
  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
    FROM public.rooms WHERE id = v_input FOR UPDATE;

  IF FOUND THEN
    v_actual_id := v_input;
  ELSE
    v_actual_id := substring(v_input from '^(.+)-[0-9]{8}$');
    IF v_actual_id IS NULL THEN
      RETURN NULL;
    END IF;
    SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
      FROM public.rooms WHERE id = v_actual_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
  END IF;

  -- Rate limit
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check — NO TOTP CHECK (recovery is the safety valve).
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
  DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

-- ── 9. Grants ──────────────────────────────────────────────────────
-- join_room and reclaim_admin changed return type (boolean → text), so
-- the DROP+CREATE cycle above dropped the existing grants. Re-grant.
REVOKE ALL ON FUNCTION
  public.verify_identity_totp(text, text),
  public.room_has_identity_totp(text),
  public.enable_identity_totp(text, text, text),
  public.disable_identity_totp(text, text),
  public.join_room(text, text, text),
  public.reclaim_admin(text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.verify_identity_totp(text, text),
  public.room_has_identity_totp(text),
  public.enable_identity_totp(text, text, text),
  public.disable_identity_totp(text, text),
  public.join_room(text, text, text),
  public.reclaim_admin(text, text, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [9/24] 20261221000000_polaris_digit_swap.sql
-- ═══════════════════════════════════════════════════════════════

-- POLARIS digit swap: identity TOTP → 5 digits, password TOTP → 8 digits.
--
-- PR #49 implemented identity TOTP with 8 digits and password TOTP with 6
-- digits. The user's final specification is the reverse:
--
--   Key A (Dynamic Room Identity): 5-digit suffix  (e.g. polaris-72943)
--   Key B (Dynamic Password):      8-digit OTP     (e.g. 91740582)
--
-- Both mechanisms remain completely independent:
--   - identity_totp_secret (Key A) — separate column, separate verify function
--   - totp_secret          (Key B) — separate column, separate verify function
--   - Neither secret is derived from the other.
--   - Both are independently enrolled, enabled, disabled, and verified.
--   - Both are required for successful authentication.
--   - The encryption key is separate from both.
--
-- This migration only changes the digit modulus and the suffix-parsing regex.
-- No secrets are rotated, no data is lost.

BEGIN;

-- ── 1. verify_totp_code (Key B / password) → 8 digits ─────────────
-- Was: % 1000000, lpad 6. Now: % 100000000, lpad 8.
CREATE OR REPLACE FUNCTION public.verify_totp_code(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;

  -- Sanitize the code: strip non-digits, pad to 8.
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 8, '0');
  IF length(v_code) != 8 THEN RETURN false; END IF;

  v_key := decode(p_secret_hex, 'hex');

  -- Check current time step and ±1 for clock drift.
  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000000)::text, 8, '0');
    IF v_otp = v_code THEN RETURN true; END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ── 2. verify_identity_totp (Key A / room identity) → 5 digits ────
-- Was: % 100000000, lpad 8. Now: % 100000, lpad 5.
CREATE OR REPLACE FUNCTION public.verify_identity_totp(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;

  -- Sanitize: strip non-digits, pad to 5.
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 5, '0');
  IF length(v_code) != 5 THEN RETURN false; END IF;

  v_key := decode(p_secret_hex, 'hex');

  -- Check current time step and ±1 for clock drift.
  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000)::text, 5, '0');
    IF v_otp = v_code THEN RETURN true; END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ── 3. room_has_identity_totp → parse 5-digit suffix ──────────────
CREATE OR REPLACE FUNCTION public.room_has_identity_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match (base name without suffix)
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has a 5-digit suffix — check the base
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')),
    false
  );
$$;

-- ── 4. room_has_totp (password) → parse 5-digit suffix for base lookup ─
CREATE OR REPLACE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    -- Exact match
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    -- Input has a 5-digit suffix — check the base (only if the base
    -- also has identity_totp_secret, confirming this is a dynamic room)
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')
     AND identity_totp_secret IS NOT NULL),
    false
  );
$$;

-- ── 5. join_room → parse 5-digit suffix ────────────────────────────
CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
  v_identity_totp text;
  v_actual_id text;
  v_suffix text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- ── Resolve the actual room ID ──────────────────────────────────
  -- Try exact match first (backward compatible with regular rooms).
  SELECT password_hash, totp_secret, identity_totp_secret
    INTO v_hash, v_totp, v_identity_totp
    FROM public.rooms WHERE id = v_input;

  IF FOUND THEN
    v_actual_id := v_input;
    -- If the room has identity TOTP, the input must include a valid
    -- 5-digit suffix. Since we matched exactly (no suffix), reject.
    IF v_identity_totp IS NOT NULL THEN
      IF (SELECT count(*) FROM public.auth_attempts
          WHERE room_id = v_actual_id AND user_id = auth.uid()
          AND attempted_at > now() - interval '10 minutes') >= 10 THEN
        RETURN NULL;
      END IF;
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  ELSE
    -- Try splitting on a trailing 5-digit suffix (identity-TOTP rooms).
    v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
    IF v_actual_id IS NULL THEN
      RETURN NULL;
    END IF;
    v_suffix := substring(v_input from '[0-9]{5}$');
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    -- The base room must have identity TOTP for the suffix to be valid.
    IF v_identity_totp IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;

  -- ── Rate limit: per-caller, per-room, 10 failures / 10 minutes ──
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- ── Banned users cannot rejoin ──────────────────────────────────
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_actual_id AND user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;

  -- ── KEY A: Verify identity suffix (5-digit TOTP, independent) ───
  IF v_identity_totp IS NOT NULL AND v_suffix IS NOT NULL THEN
    IF NOT public.verify_identity_totp(v_identity_totp, v_suffix) THEN
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  END IF;

  -- ── Static password check ───────────────────────────────────────
  IF v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- ── KEY B: Password TOTP check (8-digit, independent) ───────────
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

-- ── 6. reclaim_admin → strip 5-digit suffix (recovery bypasses TOTP) ─
CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- Try exact match first, then strip a 5-digit suffix (the admin may
  -- enter either "polaris" or "polaris-72943" for recovery).
  SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
    FROM public.rooms WHERE id = v_input FOR UPDATE;

  IF FOUND THEN
    v_actual_id := v_input;
  ELSE
    v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
    IF v_actual_id IS NULL THEN
      RETURN NULL;
    END IF;
    SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
      FROM public.rooms WHERE id = v_actual_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
  END IF;

  -- Rate limit
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check — NO TOTP CHECK (recovery is the safety valve
  -- for BOTH Key A and Key B). This prevents permanent lockout.
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
  DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [10/24] 20261222000000_room_code.sql
-- ═══════════════════════════════════════════════════════════════

-- Add a unique room code to every room.
--
-- Currently rooms use their slugified name as the primary key (e.g.
-- "polaris"). This means two rooms can't share a name, and there's no
-- short unique identifier to distinguish rooms in the admin dashboard.
--
-- This migration adds a `room_code` column: an 8-character alphanumeric
-- code (excluding ambiguous characters I, O, 0, 1) generated at creation.
-- It's unique, visible to the room creator, and shown in the admin
-- dashboard so rooms can be told apart even if their names are similar.
--
-- The room_code is also the identifier the admin uses to flag a room as
-- the POLARIS admin room:
--   UPDATE public.rooms SET is_site_admin = true WHERE room_code = 'AB3XK9QM';
--
-- The existing `id` (slugified name) remains the primary key and the way
-- rooms are joined. room_code is purely an additional tracking identifier.

BEGIN;

-- ── 1. Add room_code column ────────────────────────────────────────
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS room_code text;

-- ── 2. Backfill existing rooms with generated codes ────────────────
-- Generate an 8-char code from ABCDEFGHJKLMNPQRSTUVWXYZ23456789 (32
-- chars, excluding I, O, 0, 1 to avoid confusion). Retry on collision.
DO $$
DECLARE
  r RECORD;
  v_code text;
  attempt integer;
  i integer;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
BEGIN
  FOR r IN SELECT id FROM public.rooms WHERE room_code IS NULL LOOP
    FOR attempt IN 1..100 LOOP
      v_code := '';
      FOR i IN 1..8 LOOP
        v_code := v_code || substring(alphabet FROM floor(random() * 32)::int + 1 FOR 1);
      END LOOP;
      IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE room_code = v_code) THEN
        UPDATE public.rooms SET room_code = v_code WHERE id = r.id;
        EXIT;
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- ── 3. Enforce uniqueness and NOT NULL ─────────────────────────────
ALTER TABLE public.rooms ADD CONSTRAINT rooms_room_code_unique UNIQUE (room_code);
ALTER TABLE public.rooms ALTER COLUMN room_code SET NOT NULL;

-- ── 4. Recreate create_room to generate a code and return jsonb ────
-- The function now returns { id, room_code } as jsonb instead of just
-- the slugified id (text). This lets the client display the room_code
-- immediately after creation without a second query.
DROP FUNCTION IF EXISTS public.create_room(text, text, text, boolean);
CREATE FUNCTION public.create_room(p_name text, p_password text, p_recovery_phrase text,
  p_encryption_enabled boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id text := trim(both '-' from lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g')));
  v_code text;
  attempt integer;
  i integer;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Must be signed in'; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RAISE EXCEPTION 'Recovery phrase must be at least 8 characters';
  END IF;
  IF v_id IS NULL OR v_id IN ('', 'admin', 'avatars') OR length(v_id) > 200 THEN
    RAISE EXCEPTION 'Invalid or reserved room name';
  END IF;

  -- Generate a unique 8-char room code.
  FOR attempt IN 1..100 LOOP
    v_code := '';
    FOR i IN 1..8 LOOP
      v_code := v_code || substring(alphabet FROM floor(random() * 32)::int + 1 FOR 1);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE room_code = v_code) THEN
      EXIT;
    END IF;
  END LOOP;

  INSERT INTO public.rooms (id, name, room_code, admin_user_id, created_by, password_hash,
                            admin_recovery_hash, encryption_enabled, was_ever_encrypted)
  VALUES (v_id, trim(p_name), v_code, auth.uid(), auth.uid()::text,
          extensions.crypt(nullif(p_password, ''), extensions.gen_salt('bf')),
          extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf')),
          p_encryption_enabled, p_encryption_enabled);
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid());
  RETURN jsonb_build_object('id', v_id, 'room_code', v_code);
END;
$$;

REVOKE ALL ON FUNCTION public.create_room(text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_room(text, text, text, boolean) TO authenticated;

-- ── 4b. room_has_totp / room_has_identity_totp: also match by room_code ─
CREATE OR REPLACE FUNCTION public.room_has_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE room_code = upper(trim(p_room_id))),
    (SELECT totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    (SELECT totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')
     AND identity_totp_secret IS NOT NULL),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.room_has_identity_totp(p_room_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE room_code = upper(trim(p_room_id))),
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms WHERE id = p_room_id),
    (SELECT identity_totp_secret IS NOT NULL FROM public.rooms
     WHERE id = substring(p_room_id from '^(.+)-[0-9]{5}$')),
    false
  );
$$;

-- ── 5. Recreate rooms_public view to include room_code ─────────────
-- CREATE OR REPLACE VIEW can only append new columns at the end (it
-- matches existing columns by position, not name). So room_code goes last.
CREATE OR REPLACE VIEW public.rooms_public WITH (security_invoker = true) AS
  SELECT id, name, admin_user_id, created_by, created_at, is_site_admin,
         encryption_enabled, was_ever_encrypted, room_code FROM public.rooms;

-- Grant SELECT on the new column to authenticated users (they can see
-- room codes for rooms they're members of, via the RLS policy on rooms).
GRANT SELECT (room_code) ON public.rooms TO authenticated;

-- ── 6. Update site_admin_list_rooms to include room_code ───────────
DROP FUNCTION IF EXISTS public.site_admin_list_rooms();
CREATE FUNCTION public.site_admin_list_rooms()
RETURNS TABLE(room_id text, room_code text, room_name text, member_count bigint, message_count bigint, last_activity timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin_user() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  RETURN QUERY
    SELECT r.id, r.room_code, r.name,
      (SELECT count(*) FROM public.room_members rm WHERE rm.room_id = r.id),
      (SELECT count(*) FROM public.messages m WHERE m.room_id = r.id),
      (SELECT max(m.created_at) FROM public.messages m WHERE m.room_id = r.id)
    FROM public.rooms r WHERE NOT r.is_site_admin ORDER BY 6 ASC NULLS FIRST;
END;
$$;
REVOKE ALL ON FUNCTION public.site_admin_list_rooms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_list_rooms() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [11/24] 20261223000000_set_recovery_phrase.sql
-- ═══════════════════════════════════════════════════════════════

-- G2: The old set_room_recovery_phrase was unguarded (no session/step-up
-- checks). It has been replaced by set_recovery_phrase (defined later in
-- this file, with session/step-up guards from B1+B2). The old function
-- is NOT created in the baseline — the G2 migration drops it from
-- existing databases.

BEGIN;

-- (set_room_recovery_phrase intentionally not created — see set_recovery_phrase
--  below for the guarded version.)

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [12/24] 20261224000000_strict_attachment_policies.sql
-- ═══════════════════════════════════════════════════════════════

-- Stricter attachment security policies.
--
-- 1. Add allowed_mime_types to the chat-media bucket so Supabase Storage
--    itself rejects uploads of disallowed file types (defense in depth on
--    top of the client-side magic-byte validation).
-- 2. Add a DELETE policy so room members can delete their own attachments
--    (and admins can delete any) — needed for message deletion to clean up
--    orphaned storage objects.
-- 3. Add a per-upload size guard via the bucket's file_size_limit (already
--    set to 12 MiB, but we re-affirm it here).

BEGIN;

-- ── 1. Restrict allowed MIME types at the storage layer ──────────────
-- The client validates magic bytes before upload, but this is a server-side
-- backstop: even if a malicious client bypasses the browser, Supabase
-- Storage will reject anything not in this list.
--
-- Note: encrypted files are uploaded as application/octet-stream, so that
-- MUST be in the list. The original MIME types are included for rooms where
-- encryption is disabled.
--
-- The allowed_mime_types column is a Supabase platform feature; guard with a
-- column-existence check so local PGlite test databases (which lack it) don't
-- fail.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'storage' AND table_name = 'buckets'
      AND column_name = 'allowed_mime_types'
  ) THEN
    UPDATE storage.buckets
    SET
      file_size_limit = 12582912,
      allowed_mime_types = ARRAY[
        'application/octet-stream',
        'image/jpeg','image/png','image/gif','image/webp',
        'video/mp4','video/webm','video/quicktime',
        'audio/webm','audio/ogg','audio/mpeg','audio/mp4','audio/wav','audio/x-wav',
        'application/pdf','text/plain','application/zip',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      ]
    WHERE id = 'chat-media';
  END IF;
END $$;

-- ── 2. DELETE policy for attachment cleanup ──────────────────────────
-- Room members can delete objects in their room's folder. This is needed
-- so that when a message with media is deleted, the storage object can be
-- cleaned up too. Without this, deleted attachments become orphaned bytes
-- that only accumulate.
CREATE POLICY windowchat_delete_files
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND public.is_room_member((storage.foldername(name))[1])
  );

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [13/24] 20261225000000_profile_features.sql
-- ═══════════════════════════════════════════════════════════════

-- Profile enrichment: custom status, online/last-seen, theme color.
--
-- Adds columns to public.profiles for three new features:
--   1. Custom status message (Away, Busy, In a meeting, BRB, + custom)
--   2. Online / last-seen indicator with privacy controls
--   3. Profile theme color
--
-- All columns are nullable so existing profiles continue to work.

BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS status_set_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS hide_presence boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS theme_color text;

-- ── Presence ping function ───────────────────────────────────────────
-- Called by the client every ~30 seconds while the chat is open.
-- Only updates last_seen_at if the user hasn't hidden their presence.
CREATE OR REPLACE FUNCTION public.update_presence()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  UPDATE public.profiles
    SET last_seen_at = CASE WHEN hide_presence THEN last_seen_at ELSE now() END
    WHERE user_id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.update_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_presence() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [14/24] 20261226000000_auto_delete_inactive.sql
-- ═══════════════════════════════════════════════════════════════

-- Auto-delete inactive users with tag recycling.
--
-- Adds:
--   1. prevent_deletion flag on profiles — users can opt out of auto-deletion
--   2. cleanup_inactive_users(p_days) — SQL function that deletes users
--      inactive for > p_days, unless they opted out or are a room admin
--   3. set_prevent_deletion() — RPC for users to toggle their own setting
--   4. get_inactive_user_count(p_days) — RPC for the dashboard to preview
--   5. pg_cron schedule (if available) — runs daily
--
-- Tag recycling: when a profile row is deleted, its user_tag (UNIQUE) is
-- freed automatically. The assign_user_tag() trigger will find it available
-- for the next new user.
--
-- Safety: room admins and site admin users are NEVER auto-deleted, even if
-- inactive and not opted out — deleting them would orphan their rooms.

BEGIN;

-- ── 1. prevent_deletion flag ─────────────────────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS prevent_deletion boolean NOT NULL DEFAULT false;

-- ── 2. cleanup_inactive_users ────────────────────────────────────────
-- Deletes users whose last activity is older than p_days.
-- "Last activity" = the most recent of: last_seen_at (presence pings),
-- updated_at (profile edits), or created_at (fallback for profiles with
-- no presence data yet).
--
-- A user is eligible for deletion when ALL of:
--   - prevent_deletion = false
--   - last activity > p_days ago
--   - NOT an admin of any room (admin_user_id match)
--   - NOT a site admin (member of an is_site_admin room)
--
-- For orphaned auth.users (no profile), uses auth.users.created_at.
CREATE OR REPLACE FUNCTION public.cleanup_inactive_users(p_days integer DEFAULT 90)
RETURNS TABLE(deleted_count integer, recycled_tags integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_deleted int := 0;
  v_tags int := 0;
  v_user uuid;
  v_tag text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;

  -- Must be a site admin to run cleanup.
  IF NOT public.is_site_admin_user() THEN RETURN; END IF;

  -- ── Phase 1: inactive profiles ──────────────────────────────────
  FOR v_user, v_tag IN
    SELECT p.user_id, p.user_tag
    FROM public.profiles p
    WHERE p.prevent_deletion = false
      AND GREATEST(
        COALESCE(p.last_seen_at, p.updated_at),
        p.updated_at
      ) < now() - (p_days || ' days')::interval
      -- NOT an admin of any room
      AND NOT EXISTS (
        SELECT 1 FROM public.rooms r WHERE r.admin_user_id = p.user_id
      )
      -- NOT a site admin room member
      AND NOT EXISTS (
        SELECT 1 FROM public.room_members rm
        JOIN public.rooms r ON r.id = rm.room_id
        WHERE rm.user_id = p.user_id AND r.is_site_admin = true
      )
  LOOP
    -- Delete dependent rows first (no FK cascade from profiles to these)
    DELETE FROM public.room_members WHERE user_id = v_user;
    DELETE FROM public.user_public_keys WHERE user_id = v_user;
    DELETE FROM public.key_packages WHERE recipient_user_id = v_user OR admin_user_id = v_user;
    DELETE FROM public.room_bans WHERE user_id = v_user;
    -- Delete the profile (frees the user_tag)
    DELETE FROM public.profiles WHERE user_id = v_user;
    -- Delete the auth.users row (cascades to auth_attempts via FK)
    DELETE FROM auth.users WHERE id = v_user;
    v_deleted := v_deleted + 1;
    IF v_tag IS NOT NULL THEN v_tags := v_tags + 1; END IF;
  END LOOP;

  -- ── Phase 2: orphaned auth.users (no profile, no memberships) ───
  FOR v_user IN
    SELECT u.id
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.user_id = u.id)
      AND u.created_at < now() - (p_days || ' days')::interval
  LOOP
    DELETE FROM auth.users WHERE id = v_user;
    v_deleted := v_deleted + 1;
  END LOOP;

  RETURN QUERY SELECT v_deleted, v_tags;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_inactive_users(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cleanup_inactive_users(integer) TO authenticated;

-- ── 3. set_prevent_deletion ──────────────────────────────────────────
-- Lets a user toggle their own prevent_deletion flag.
CREATE OR REPLACE FUNCTION public.set_prevent_deletion(p_prevent boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  UPDATE public.profiles
    SET prevent_deletion = p_prevent, updated_at = now()
    WHERE user_id = auth.uid();
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.set_prevent_deletion(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_prevent_deletion(boolean) TO authenticated;

-- ── 4. get_inactive_user_count ───────────────────────────────────────
-- Preview how many users would be cleaned up. For the dashboard.
CREATE OR REPLACE FUNCTION public.get_inactive_user_count(p_days integer DEFAULT 90)
RETURNS TABLE(inactive_profiles integer, orphaned_users integer, recycled_tags_available integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_profiles int := 0;
  v_orphans int := 0;
  v_tags int := 0;
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT public.is_site_admin_user() THEN RETURN; END IF;

  SELECT count(*), count(user_tag)
    INTO v_profiles, v_tags
    FROM public.profiles p
    WHERE p.prevent_deletion = false
      AND GREATEST(COALESCE(p.last_seen_at, p.updated_at), p.updated_at)
        < now() - (p_days || ' days')::interval
      AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.admin_user_id = p.user_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.room_members rm
        JOIN public.rooms r ON r.id = rm.room_id
        WHERE rm.user_id = p.user_id AND r.is_site_admin = true
      );

  SELECT count(*)
    INTO v_orphans
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.user_id = u.id)
      AND u.created_at < now() - (p_days || ' days')::interval;

  RETURN QUERY SELECT v_profiles, v_orphans, v_tags;
END;
$$;

REVOKE ALL ON FUNCTION public.get_inactive_user_count(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_inactive_user_count(integer) TO authenticated;

-- ── 5. Schedule with pg_cron if available ────────────────────────────
-- Runs daily at 3 AM UTC. Uses a short inactivity window when auto-running
-- so orphaned anonymous sessions (which pile up from forgotten tabs) are
-- cleaned frequently, while real profiles get the full 90-day grace.
-- Uses $cron$ / $job$ tags to avoid PGlite's nested dollar-quoting issue.
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup_inactive_users') THEN
      PERFORM cron.schedule(
        'cleanup_inactive_users',
        '0 3 * * *',
        $job$SELECT public.cleanup_inactive_users(90);$job$
      );
    END IF;
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [15/24] 20261227000000_batch1_stop_the_bleeding.sql
-- ═══════════════════════════════════════════════════════════════

-- Batch 1: Stop the bleeding — security fixes for storage, profiles, and admin check.
--
-- Covers checklist items:
--   H-2  Any member can delete/swap every attachment in the room
--   M-1  New profile columns have no UPDATE grant — saving a profile fails
--   M-5  Tag pool can be exhausted; users can edit updated_at
--   L-9  Hidden last_seen_at is still readable
--   L-11 Anyone can ask whether any user id is a site admin
--
-- All changes are additive or tightening: no data is deleted.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- H-2: Storage DELETE policy — only the uploader or room admin can delete
-- ═══════════════════════════════════════════════════════════════════
-- The old policy let ANY room member delete ANY attachment in the room.
-- Now only the file's owner (uploader) or the room admin can delete.
-- owner_id is text (current Supabase); older projects also have owner (uuid).
DROP POLICY IF EXISTS windowchat_delete_files ON storage.objects;

CREATE POLICY windowchat_delete_files
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND (
      owner_id = auth.uid()::text
      OR public.is_room_admin((storage.foldername(name))[1])
    )
  );

-- ═══════════════════════════════════════════════════════════════════
-- M-1: Profile column grants
-- ═══════════════════════════════════════════════════════════════════
-- The profile_features and auto_delete migrations added status,
-- status_set_at, last_seen_at, hide_presence, theme_color, and
-- prevent_deletion — but never granted UPDATE on them to authenticated.
-- Saving a profile touched those columns and the whole UPDATE failed.

-- Grant UPDATE on the columns users are allowed to change.
GRANT UPDATE (display_name, bio, avatar_path, status, theme_color,
              hide_presence, prevent_deletion)
  ON public.profiles TO authenticated;

-- Revoke UPDATE on updated_at — users must not fake it (feeds cleanup).
-- The trigger below sets it automatically.
REVOKE UPDATE (updated_at) ON public.profiles FROM authenticated;

-- Narrow the table-wide INSERT grant so a new profile cannot start with
-- a fabricated last_seen_at or updated_at.
REVOKE INSERT ON public.profiles FROM authenticated;
GRANT INSERT (user_id, display_name, bio, avatar_path, status, theme_color,
              hide_presence, prevent_deletion)
  ON public.profiles TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- M-1 / M-5: Server-set timestamps via trigger
-- ═══════════════════════════════════════════════════════════════════
-- updated_at and status_set_at are now set by the server, not the client.
-- This prevents users from faking updated_at (which feeds the cleanup rule).
CREATE OR REPLACE FUNCTION public.set_profile_timestamps()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Always update updated_at on every change.
  NEW.updated_at := now();

  -- Set status_set_at only when the status actually changes.
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.status_set_at := now();
    END IF;
  ELSE
    -- On INSERT, set status_set_at if a status was provided.
    IF NEW.status IS NOT NULL THEN
      NEW.status_set_at := now();
    END IF;
  END IF;

  -- L-9: When hide_presence is turned on, clear last_seen_at so the old
  -- value is not readable by other members.
  IF TG_OP = 'UPDATE' AND NEW.hide_presence = true AND OLD.hide_presence = false THEN
    NEW.last_seen_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_profile_timestamps() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS profiles_set_timestamps ON public.profiles;
CREATE TRIGGER profiles_set_timestamps
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_profile_timestamps();

-- ═══════════════════════════════════════════════════════════════════
-- M-5: Tag pool — assign NULL instead of raising when exhausted
-- ═══════════════════════════════════════════════════════════════════
-- The original function raised an exception when all 10,000 tags were
-- taken, which blocked new profile creation. Now it assigns NULL.
CREATE OR REPLACE FUNCTION public.assign_user_tag() RETURNS trigger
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
  -- Pool exhausted: assign NULL instead of raising (M-5).
  NEW.user_tag := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_user_tag() FROM PUBLIC, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- L-11: is_site_admin_user must only check auth.uid(), not any arbitrary id
-- ═══════════════════════════════════════════════════════════════════
-- The function accepted a p_user_id parameter, so any signed-in user
-- could pass any UUID and learn whether that person is a site admin.
-- Now it ignores the parameter and always checks the caller.
CREATE OR REPLACE FUNCTION public.is_site_admin_user(p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.room_members m JOIN public.rooms r ON r.id = m.room_id
    WHERE m.user_id = auth.uid() AND r.is_site_admin
  );
$$;

-- The grant stays (server code depends on it), but the function now
-- only ever checks the caller.

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [16/24] 20261228000000_batch2_safe_auto_delete.sql
-- ═══════════════════════════════════════════════════════════════

-- Batch 2: Make auto-delete safe (H-1, M-2).
--
-- H-1: The old activity check used GREATEST(COALESCE(last_seen_at,
-- updated_at), updated_at). When a user turned on hide_presence,
-- last_seen_at stopped moving, and after 90 days from their last profile
-- edit they looked inactive — even if they chatted every day. The fix:
-- a private last_active_at column that update_presence() always sets,
-- regardless of hide_presence.
--
-- Also adds: dry-run mode, 14-day quarantine, minimum 30 days, audit
-- table, and a dashboard confirmation flow.
--
-- M-2: The pg_cron job called cleanup_inactive_users(90) with no user
-- context, so auth.uid() was NULL and the function returned immediately.
-- The UI said "Runs automatically daily at 3 AM UTC" which was false.
-- The cron job is dropped; cleanup is manual-only from the dashboard.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- H-1: Add last_active_at — always updated, unaffected by hide_presence
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS last_active_at timestamptz NOT NULL DEFAULT now();

-- Backfill: set last_active_at to the best known activity time.
-- This prevents existing users from suddenly looking inactive.
UPDATE public.profiles
  SET last_active_at = GREATEST(
    COALESCE(last_seen_at, updated_at),
    updated_at
  )
WHERE last_active_at IS NULL OR last_active_at = updated_at;

-- ═══════════════════════════════════════════════════════════════════
-- H-1: Add pending_deletion_at for quarantine
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS pending_deletion_at timestamptz;

-- ═══════════════════════════════════════════════════════════════════
-- H-1: Audit table for all site admin actions
-- ═══════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.site_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL,
  actor_id uuid,
  target_count integer NOT NULL DEFAULT 0,
  target_ids uuid[] NOT NULL DEFAULT '{}',
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.site_admin_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY site_admin_audit_select ON public.site_admin_audit
  FOR SELECT TO authenticated USING (public.is_site_admin_user());
REVOKE ALL ON public.site_admin_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.site_admin_audit TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-1: update_presence() always sets last_active_at
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.update_presence()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  UPDATE public.profiles
    SET last_active_at = now(),
        last_seen_at = CASE WHEN hide_presence THEN last_seen_at ELSE now() END,
        pending_deletion_at = NULL
    WHERE user_id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.update_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_presence() TO authenticated;

-- Drop old signatures first — return types changed.
DROP FUNCTION IF EXISTS public.get_inactive_user_count(integer);
DROP FUNCTION IF EXISTS public.cleanup_inactive_users(integer);

-- ═══════════════════════════════════════════════════════════════════
-- H-1: get_inactive_user_count — now uses last_active_at
-- ═══════════════════════════════════════════════════════════════════
CREATE FUNCTION public.get_inactive_user_count(p_days integer DEFAULT 90)
RETURNS TABLE(inactive_profiles bigint, recycled_tags_available bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT public.is_site_admin_user() THEN RETURN; END IF;
  IF p_days < 30 THEN RAISE EXCEPTION 'Minimum inactivity period is 30 days'; END IF;

  RETURN QUERY
    SELECT
      count(*) AS inactive_profiles,
      count(*) FILTER (WHERE user_tag IS NOT NULL) AS recycled_tags_available
    FROM public.profiles p
    WHERE p.prevent_deletion = false
      AND p.last_active_at < now() - (p_days || ' days')::interval
      AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.admin_user_id = p.user_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.room_members rm
        JOIN public.rooms r ON r.id = rm.room_id
        WHERE rm.user_id = p.user_id AND r.is_site_admin = true
      );
END;
$$;

REVOKE ALL ON FUNCTION public.get_inactive_user_count(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_inactive_user_count(integer) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-1: cleanup_inactive_users — safe with dry-run, quarantine, audit
-- ═══════════════════════════════════════════════════════════════════
-- Phase 1 (always): mark inactive users with pending_deletion_at = now().
--   Any activity (update_presence) clears the mark.
-- Phase 2 (only when p_dry_run = false): delete users whose
--   pending_deletion_at is older than 14 days AND who are still inactive.
-- Phase 3 (always): clean up orphaned auth.users (no profile, no memberships).
--
-- Returns: { deleted_count, recycled_tags, marked_count, dry_run }
CREATE FUNCTION public.cleanup_inactive_users(
  p_days integer DEFAULT 90,
  p_dry_run boolean DEFAULT true
)
RETURNS TABLE(
  deleted_count integer,
  recycled_tags integer,
  marked_count integer,
  dry_run boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_marked int := 0;
  v_deleted int := 0;
  v_tags int := 0;
  v_user uuid;
  v_tag text;
  v_ids uuid[] := '{}';
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT public.is_site_admin_user() THEN RETURN; END IF;
  IF p_days < 30 THEN RAISE EXCEPTION 'Minimum inactivity period is 30 days'; END IF;

  -- ── Phase 1: Mark inactive users for quarantine ────────────────
  -- Only mark those not already marked (don't reset the quarantine clock).
  UPDATE public.profiles
    SET pending_deletion_at = now()
    WHERE prevent_deletion = false
      AND pending_deletion_at IS NULL
      AND last_active_at < now() - (p_days || ' days')::interval
      AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.admin_user_id = profiles.user_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.room_members rm
        JOIN public.rooms r ON r.id = rm.room_id
        WHERE rm.user_id = profiles.user_id AND r.is_site_admin = true
      );

  GET DIAGNOSTICS v_marked = ROW_COUNT;

  -- ── Phase 2: Delete quarantined users past the 14-day grace ─────
  IF NOT p_dry_run THEN
    FOR v_user, v_tag IN
      SELECT p.user_id, p.user_tag
      FROM public.profiles p
      WHERE p.prevent_deletion = false
        AND p.pending_deletion_at IS NOT NULL
        AND p.pending_deletion_at < now() - interval '14 days'
        AND p.last_active_at < now() - (p_days || ' days')::interval
    LOOP
      -- Delete dependent rows first
      DELETE FROM public.room_members WHERE user_id = v_user;
      DELETE FROM public.user_public_keys WHERE user_id = v_user;
      DELETE FROM public.key_packages WHERE recipient_user_id = v_user OR admin_user_id = v_user;
      DELETE FROM public.room_bans WHERE user_id = v_user;
      DELETE FROM public.profiles WHERE user_id = v_user;
      DELETE FROM auth.users WHERE id = v_user;
      v_deleted := v_deleted + 1;
      IF v_tag IS NOT NULL THEN v_tags := v_tags + 1; END IF;
      v_ids := array_append(v_ids, v_user);
    END LOOP;

    -- ── Phase 3: Orphaned auth.users (no profile, no memberships) ──
    FOR v_user IN
      SELECT u.id
      FROM auth.users u
      WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM public.room_members rm WHERE rm.user_id = u.id)
        AND u.created_at < now() - (p_days || ' days')::interval
    LOOP
      DELETE FROM auth.users WHERE id = v_user;
      v_deleted := v_deleted + 1;
      v_ids := array_append(v_ids, v_user);
    END LOOP;
  END IF;

  -- ── Audit record ───────────────────────────────────────────────
  INSERT INTO public.site_admin_audit (action, actor_id, target_count, target_ids, detail)
  VALUES (
    CASE WHEN p_dry_run THEN 'cleanup_dry_run' ELSE 'cleanup_executed' END,
    auth.uid(),
    v_deleted,
    v_ids,
    jsonb_build_object(
      'days', p_days,
      'marked', v_marked,
      'recycled_tags', v_tags
    )
  );

  RETURN QUERY SELECT v_deleted, v_tags, v_marked, p_dry_run;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_inactive_users(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cleanup_inactive_users(integer, boolean) TO authenticated;

-- Drop the old signature so callers can't reach the unsafe version.
DROP FUNCTION IF EXISTS public.cleanup_inactive_users(integer);

-- ═══════════════════════════════════════════════════════════════════
-- M-2: Remove the broken pg_cron job
-- ═══════════════════════════════════════════════════════════════════
-- The cron job called cleanup_inactive_users(90) with no user context,
-- so auth.uid() was NULL and the function returned immediately. The UI
-- text "Runs automatically daily at 3 AM UTC" was false.
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup_inactive_users') THEN
      PERFORM cron.unschedule('cleanup_inactive_users');
    END IF;
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [17/24] 20261229000000_batch3_encryption_lock.sql
-- ═══════════════════════════════════════════════════════════════

-- Batch 3: No silent plaintext (H-3).
--
-- Once a room has was_ever_encrypted = true, encryption_enabled cannot be
-- turned off. The DB function set_room_encryption is revoked from
-- authenticated, and a BEFORE UPDATE trigger enforces it at the DB level
-- so even direct SQL (or a future function) cannot disable it.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- H-3: Trigger — prevent disabling encryption once it was ever enabled
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.prevent_encryption_disable()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- If the room was ever encrypted and someone tries to turn it off, reject.
  IF OLD.was_ever_encrypted = true AND NEW.encryption_enabled = false THEN
    RAISE EXCEPTION 'Encryption cannot be disabled once it has been enabled for a room';
  END IF;
  -- was_ever_encrypted is sticky: once true, always true.
  IF OLD.was_ever_encrypted = true THEN
    NEW.was_ever_encrypted := true;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_encryption_disable() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS rooms_prevent_encryption_disable ON public.rooms;
CREATE TRIGGER rooms_prevent_encryption_disable
  BEFORE UPDATE OF encryption_enabled, was_ever_encrypted ON public.rooms
  FOR EACH ROW EXECUTE FUNCTION public.prevent_encryption_disable();

-- ═══════════════════════════════════════════════════════════════════
-- H-3: Revoke the set_room_encryption function from authenticated
-- ═══════════════════════════════════════════════════════════════════
-- The function still exists (for migrations and internal use) but
-- authenticated users can no longer call it. The client-side
-- setRoomEncryption function is removed from rooms.ts.
REVOKE EXECUTE ON FUNCTION public.set_room_encryption(text, boolean) FROM authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [18/24] 20261230000000_batch4_drop_old_functions.sql
-- ═══════════════════════════════════════════════════════════════

-- Batch 4: O-1 — Drop old join_room / reclaim_admin signatures.
--
-- The baseline created 2-argument versions that skip the Key A / Key B
-- TOTP checks. Later migrations added 3-argument versions (with
-- p_totp_code DEFAULT NULL) but never dropped the old ones. With both
-- overloads present, a 2-argument call reaches the old version by exact
-- match, bypassing TOTP.
--
-- We drop the exact old signatures only. The 3-arg versions (which
-- return text and enforce TOTP) are untouched.

BEGIN;

-- Old 2-arg join_room (returns boolean, no TOTP check)
DROP FUNCTION IF EXISTS public.join_room(text, text);

-- Old 2-arg reclaim_admin (returns boolean, no TOTP check)
DROP FUNCTION IF EXISTS public.reclaim_admin(text, text);

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [19/24] 20261231000000_batch6_fix_nested_dollar_quotes.sql
-- ═══════════════════════════════════════════════════════════════

-- L-1: Re-issue migration 18's statements with distinct dollar-quote tags
-- so PGlite (and any other parser that can't handle nested $$) can apply it.
--
-- Migration 20261218000000_security_hardening.sql uses nested $$ inside
-- DO $$ ... $$ blocks, which breaks PGlite. The original migration is
-- applied correctly on live Supabase, so this migration is idempotent:
-- it re-creates the constraint and cron job only if they don't exist.

BEGIN;

-- ── 1. Message content length limit ───────────────────────────────
DO $len$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'messages_content_length_check'
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT messages_content_length_check
      CHECK (content IS NULL OR length(content) <= 20000);
  END IF;
END $len$;

-- ── 2. Schedule auth_attempts cleanup (if pg_cron is available) ────
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'cleanup_auth_attempts'
    ) THEN
      PERFORM cron.schedule(
        'cleanup_auth_attempts',
        '*/5 * * * *',
        $job$SELECT public.cleanup_auth_attempts();$job$
      );
    END IF;
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [20/24] 20270101000000_batch7_join_room_timing.sql
-- ═══════════════════════════════════════════════════════════════

-- L-8: Prevent timing-based room enumeration in join_room.
--
-- When a room does not exist, join_room returns NULL immediately without
-- running a bcrypt comparison. When the room does exist, it runs
-- extensions.crypt(p_password, v_hash) which is deliberately slow. An
-- attacker can measure response time to learn which room names exist.
--
-- Fix: always run a bcrypt comparison (against a dummy hash) before
-- returning NULL for a non-existent room, so the timing is similar
-- regardless of whether the room exists.

BEGIN;

CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
  v_identity_totp text;
  v_actual_id text;
  v_suffix text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- ── Resolve the actual room ID ──────────────────────────────────
  -- Try exact match first (backward compatible with regular rooms).
  SELECT password_hash, totp_secret, identity_totp_secret
    INTO v_hash, v_totp, v_identity_totp
    FROM public.rooms WHERE id = v_input;

  IF FOUND THEN
    v_actual_id := v_input;
    -- If the room has identity TOTP, the input must include a valid
    -- suffix. Since we matched exactly (no suffix), reject.
    IF v_identity_totp IS NOT NULL THEN
      IF (SELECT count(*) FROM public.auth_attempts
          WHERE room_id = v_actual_id AND user_id = auth.uid()
          AND attempted_at > now() - interval '10 minutes') >= 10 THEN
        RETURN NULL;
      END IF;
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
  ELSE
    -- Try splitting on a trailing suffix (identity-TOTP rooms).
    v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
    IF v_actual_id IS NULL THEN
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
    v_suffix := substring(v_input from '[0-9]{5}$');
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    IF NOT FOUND THEN
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
    -- The base room must have identity TOTP for the suffix to be valid.
    IF v_identity_totp IS NULL THEN
      -- L-8: dummy bcrypt to normalize timing
      PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
      RETURN NULL;
    END IF;
  END IF;

  -- ── Rate limit: per-caller, per-room, 10 failures / 10 minutes ──
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- ── Banned users cannot rejoin ──────────────────────────────────
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_actual_id AND user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;

  -- ── KEY A: Verify identity suffix (TOTP, independent) ───────────
  IF v_identity_totp IS NOT NULL AND v_suffix IS NOT NULL THEN
    IF NOT public.verify_identity_totp(v_identity_totp, v_suffix) THEN
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  END IF;

  -- ── Static password check ───────────────────────────────────────
  IF v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- ── KEY B: Password TOTP check (independent) ────────────────────
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;

REVOKE ALL ON FUNCTION public.join_room(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room(text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [21/24] 20270102000000_batch5_m3_announcements_links.sql
-- ═══════════════════════════════════════════════════════════════

-- Batch 5: M-3 — prevent forged announcements and outside links.
--
-- 1. Replace the table-wide INSERT grant on messages with a column-level
--    grant that excludes is_announcement and announcement_data. Only the
--    SECURITY DEFINER key-distribution function can create announcements.
-- 2. Add CHECK constraints so media_path and avatar_path can never
--    contain "://" — preventing outside links from being stored as
--    attachment paths or avatar paths.
-- 3. Revoke the direct INSERT on is_announcement/announcement_data that
--    migration 17 granted to authenticated.

BEGIN;

-- ── 1. Column-level INSERT grant on messages ───────────────────────
-- Revoke the old table-wide grant first.
REVOKE INSERT ON public.messages FROM authenticated;

-- Grant INSERT only on the columns a regular member needs.
-- is_announcement and announcement_data are excluded — only the
-- SECURITY DEFINER function (distribute_key_package) sets those.
GRANT INSERT (
  room_id,
  sender_name,
  sender_user_id,
  content,
  media_path,
  media_type,
  media_encrypted,
  file_name,
  file_size,
  duration_seconds
) ON public.messages TO authenticated;

-- A5: Grant INSERT on sender_signature so authenticated room members can
-- send signed messages (M-7). This MUST come after the main INSERT grant
-- above, because the REVOKE INSERT just above it wipes earlier column grants.
GRANT INSERT (sender_signature) ON public.messages TO authenticated;

-- Keep SELECT on all columns (members need to read announcements).
GRANT SELECT ON public.messages TO authenticated;

-- Revoke direct column INSERT on announcement columns from migration 17.
REVOKE INSERT (is_announcement, announcement_data) ON public.messages FROM authenticated;

-- ── 2. CHECK: media_path must not contain "://" ───────────────────
-- A legitimate media_path is a storage path like "room-uuid/filename"
-- or an avatar path like "avatars/user-uuid/filename". It must never
-- be a full URL (http://evil.example/...).
ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_media_path_no_url_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_media_path_no_url_check
  CHECK (media_path IS NULL OR media_path NOT LIKE '%://%');

-- ── 3. CHECK: avatar_path must not contain "://" ──────────────────
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_avatar_path_no_url_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_avatar_path_no_url_check
  CHECK (avatar_path IS NULL OR avatar_path NOT LIKE '%://%');

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [22/24] 20270103000000_batch7_polaris_hardening.sql
-- ═══════════════════════════════════════════════════════════════

-- Batch 7: O-4, O-7, O-8 — POLARIS hardening (no owner decision needed).
--
-- O-4: Destructive server functions must refuse to operate on rooms
--   flagged is_site_admin = true. A room admin of the POLARIS room could
--   otherwise delete it or wipe its messages.
-- O-7: bcrypt cost raised from the default (6) to 10 for all new and
--   changed password hashes. Existing hashes are not changed.
-- O-8: TOTP replay prevention — store the last accepted time step per
--   room and reject any code at or before it. Clock skew is already
--   ±1 step (kept). Password minimums enforced in the UI.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- O-4: Add is_site_admin check to destructive DB functions.
-- ═══════════════════════════════════════════════════════════════════
-- site_admin_delete_room already checks is_site_admin_user() — it is
-- the site-admin path. The room-admin path (adminDeleteRoom /
-- adminClearRoomMessages) calls deleteRooms/clearMessagesFor which use
-- the service role directly. We add a DB-level guard: a new function
-- the server calls to check that the target room is NOT a site-admin
-- room before performing room-admin destructive actions.

CREATE OR REPLACE FUNCTION public.is_protected_room(p_room_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    (SELECT is_site_admin FROM public.rooms WHERE id = p_room_id),
    false
  );
$$;
REVOKE ALL ON FUNCTION public.is_protected_room(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_protected_room(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-7: Raise bcrypt cost to 10 for new hashes.
-- ═══════════════════════════════════════════════════════════════════
-- change_room_password and create_room / set_recovery_phrase use
-- gen_salt('bf') which defaults to cost 6. We replace them with
-- gen_salt('bf', 10). Existing hashes keep cost 6 until the admin
-- next changes the password (at which point they upgrade).

CREATE OR REPLACE FUNCTION public.change_room_password(p_room_id text, p_new_password text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.rooms SET password_hash = extensions.crypt(nullif(p_new_password, ''), extensions.gen_salt('bf', 10))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.change_room_password(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_room_password(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_recovery_phrase(p_room_id text, p_recovery_phrase text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET admin_recovery_hash = extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf', 10))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.set_recovery_phrase(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recovery_phrase(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-8: TOTP replay prevention.
-- ═══════════════════════════════════════════════════════════════════
-- Add columns to track the last accepted time step for each secret.
-- When a code is accepted, we store the counter. Any future code at
-- or before that counter is rejected — a code is single-use.

ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS last_totp_step bigint;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS last_identity_step bigint;

-- G3: Staging columns for staged TOTP replacement.
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS pending_totp_secret text;
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS pending_identity_totp_secret text;

-- verify_totp_code: now records the accepted step and rejects replays.
-- Must become VOLATILE (it writes). Clock skew stays ±1.
CREATE OR REPLACE FUNCTION public.verify_totp_code(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
  v_room_id text;
  v_last_step bigint;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 8, '0');
  IF length(v_code) != 8 THEN RETURN false; END IF;
  v_key := decode(p_secret_hex, 'hex');

  -- Find the room that owns this secret, to read/write the last step.
  SELECT id, last_totp_step INTO v_room_id, v_last_step
    FROM public.rooms WHERE totp_secret = p_secret_hex LIMIT 1;

  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    -- O-8: reject if this step was already used (replay).
    IF v_last_step IS NOT NULL AND v_counter <= v_last_step THEN
      CONTINUE;
    END IF;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000000)::text, 8, '0');
    IF v_otp = v_code THEN
      -- Record the accepted step to prevent replay.
      IF v_room_id IS NOT NULL THEN
        UPDATE public.rooms SET last_totp_step = v_counter WHERE id = v_room_id;
      END IF;
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.verify_totp_code(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_totp_code(text, text) TO authenticated;

-- verify_identity_totp: same replay protection.
CREATE OR REPLACE FUNCTION public.verify_identity_totp(p_secret_hex text, p_code text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key bytea;
  v_counter bigint;
  v_time bytea;
  v_hash bytea;
  v_offset integer;
  v_binary bigint;
  v_otp text;
  v_code text;
  i integer;
  v_room_id text;
  v_last_step bigint;
BEGIN
  IF p_secret_hex IS NULL OR p_code IS NULL THEN RETURN false; END IF;
  v_code := lpad(regexp_replace(p_code, '[^0-9]', '', 'g'), 5, '0');
  IF length(v_code) != 5 THEN RETURN false; END IF;
  v_key := decode(p_secret_hex, 'hex');

  SELECT id, last_identity_step INTO v_room_id, v_last_step
    FROM public.rooms WHERE identity_totp_secret = p_secret_hex LIMIT 1;

  FOR i IN -1..1 LOOP
    v_counter := floor(extract(epoch from now()) / 30)::bigint + i;
    IF v_last_step IS NOT NULL AND v_counter <= v_last_step THEN
      CONTINUE;
    END IF;
    v_time := int8send(v_counter);
    v_hash := extensions.hmac(v_time, v_key, 'sha1');
    v_offset := (get_byte(v_hash, 19) & 15)::integer;
    v_binary := ((get_byte(v_hash, v_offset) & 127)::bigint << 24) |
                ((get_byte(v_hash, v_offset + 1) & 255)::bigint << 16) |
                ((get_byte(v_hash, v_offset + 2) & 255)::bigint << 8) |
                (get_byte(v_hash, v_offset + 3) & 255)::bigint;
    v_otp := lpad((v_binary % 100000)::text, 5, '0');
    IF v_otp = v_code THEN
      IF v_room_id IS NOT NULL THEN
        UPDATE public.rooms SET last_identity_step = v_counter WHERE id = v_room_id;
      END IF;
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.verify_identity_totp(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_identity_totp(text, text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G3: Staged TOTP replacement — begin/confirm/cancel
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.begin_totp_replacement(
  p_room_id text, p_new_secret_hex text, p_new_code text,
  p_current_code text DEFAULT NULL, p_recovery_code text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_existing_secret text;
  v_recovery_match uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  SELECT totp_secret INTO v_existing_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_existing_secret IS NULL THEN RETURN false; END IF;
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.verify_totp_code(p_new_secret_hex, p_new_code) THEN
    RETURN false;
  END IF;
  IF p_current_code IS NOT NULL AND public.verify_totp_code(v_existing_secret, p_current_code) THEN
    NULL;
  ELSIF p_recovery_code IS NOT NULL THEN
    SELECT id INTO v_recovery_match FROM public.polaris_recovery_codes
      WHERE room_id = p_room_id AND used_at IS NULL
        AND extensions.crypt(p_recovery_code, code_hash) = code_hash LIMIT 1;
    IF v_recovery_match IS NULL THEN RETURN false; END IF;
    UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_recovery_match;
  ELSE
    RETURN false;
  END IF;
  UPDATE public.rooms SET pending_totp_secret = p_new_secret_hex
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_totp_replacement(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_totp_replacement(text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_totp_replacement(p_room_id text, p_new_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_pending_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  SELECT pending_totp_secret INTO v_pending_secret
    FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid();
  IF v_pending_secret IS NULL THEN RETURN false; END IF;
  IF NOT public.verify_totp_code(v_pending_secret, p_new_code) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET totp_secret = v_pending_secret, pending_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_totp_replacement(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_totp_replacement(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_totp_replacement(p_room_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  UPDATE public.rooms SET pending_totp_secret = NULL, pending_identity_totp_secret = NULL
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_totp_replacement(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_totp_replacement(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [23/24] 20270104000000_batch7_recovery_sessions.sql
-- ═══════════════════════════════════════════════════════════════

-- Batch 7 part 2: H-4 recovery codes + O-2/O-3 admin sessions and step-up.
--
-- Owner decisions:
--   H-4: 10 one-time offline codes, shown once on screen, never emailed.
--        Codes work immediately. Recovery phrase path has a 24h delay.
--        Any recovery attempt sends an email alert (recorded in
--        polaris_recovery_alerts; the owner sets up email forwarding via
--        a Supabase Edge Function or pg_net webhook).
--        Owner can cancel a pending phrase recovery from a logged-in session.
--        User must type one code back to confirm codes are saved before
--        anything is switched on. Recovery phrase stays until then.
--   O-2:  Server-side admin session: 20 min idle, 8h absolute. Log Off
--         ends it on the server.
--   O-3:  3 tiers: routine (normal session), sensitive (Key B code from
--         last 5 min), critical (fresh code + typed confirmation).
--         Critical: disable authenticator, delete room, run cleanup,
--         regenerate recovery codes, change password/recovery phrase.
--   Constraint: session timeouts are NOT enforced until recovery codes
--         are generated AND confirmed saved.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: Recovery codes table (one-time, hashed with bcrypt cost 10)
-- ═══════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.polaris_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.polaris_recovery_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_codes_admin_select ON public.polaris_recovery_codes
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.admin_user_id = auth.uid())
  );
CREATE POLICY recovery_codes_admin_delete ON public.polaris_recovery_codes
  FOR DELETE TO authenticated USING (
    EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.admin_user_id = auth.uid())
  );
REVOKE ALL ON public.polaris_recovery_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.polaris_recovery_codes TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: Recovery alerts table (any recovery attempt — code or phrase)
-- ═══════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.polaris_recovery_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('code', 'phrase')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'cancelled')),
  actor_ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completes_at timestamptz  -- 24h after created_at for phrase path; NULL for code
);
ALTER TABLE public.polaris_recovery_alerts ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_alerts_admin_select ON public.polaris_recovery_alerts
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = room_id AND r.admin_user_id = auth.uid())
  );
REVOKE ALL ON public.polaris_recovery_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.polaris_recovery_alerts TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- B4: send_recovery_alert — helper to insert a recovery alert row.
-- Called by use_recovery_code and reclaim_admin.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.send_recovery_alert(
  p_room_id text, p_method text, p_status text DEFAULT 'pending'
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_alert_id uuid;
  v_completes_at timestamptz;
BEGIN
  IF p_method = 'phrase' AND p_status = 'pending' THEN
    v_completes_at := now() + interval '24 hours';
  END IF;
  INSERT INTO public.polaris_recovery_alerts (room_id, method, status, completes_at)
    VALUES (p_room_id, p_method, p_status, v_completes_at)
    RETURNING id INTO v_alert_id;
  RETURN v_alert_id;
END;
$$;
REVOKE ALL ON FUNCTION public.send_recovery_alert(text, text, text) FROM PUBLIC, anon, authenticated;

-- G5: Partial unique index — one pending recovery request per room.
CREATE UNIQUE INDEX IF NOT EXISTS polaris_recovery_alerts_one_pending_per_room
  ON public.polaris_recovery_alerts (room_id)
  WHERE status = 'pending';

-- ═══════════════════════════════════════════════════════════════════
-- H-4: Flag on rooms — recovery codes confirmed saved
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS recovery_codes_confirmed boolean NOT NULL DEFAULT false;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: Admin sessions table (server-side timeout)
-- ═══════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.polaris_admin_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  step_up_at timestamptz,        -- when Key B was last verified (sensitive tier)
  critical_step_up_at timestamptz, -- when Key B was verified for critical tier
  expires_at timestamptz NOT NULL, -- started_at + 8h
  ended_at timestamptz             -- NULL = active; set by Log Off
);
ALTER TABLE public.polaris_admin_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_sessions_self ON public.polaris_admin_sessions
  FOR ALL TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.polaris_admin_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.polaris_admin_sessions TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: generate_recovery_codes(p_room_id) — SECURITY DEFINER
-- Generates 10 random 8-character alphanumeric codes, stores bcrypt
-- hashes, returns the plaintext codes once. Caller must be room admin.
-- Old codes are deleted first. Sets recovery_codes_confirmed = false.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.generate_recovery_codes(p_room_id text)
RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_codes text[] := '{}';
  v_code text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i integer;
  j integer;
BEGIN
  IF auth.uid() IS NULL THEN RETURN '{}'::text[]; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN '{}'::text[];  -- not authorized
  END IF;

  -- Delete old codes for this room.
  DELETE FROM public.polaris_recovery_codes WHERE room_id = p_room_id;

  -- Generate 10 codes.
  FOR i IN 1..10 LOOP
    v_code := '';
    FOR j IN 1..8 LOOP
      v_code := v_code || substr(v_chars, floor(random() * length(v_chars))::integer + 1, 1);
    END LOOP;
    v_codes := array_append(v_codes, v_code);
    INSERT INTO public.polaris_recovery_codes (room_id, code_hash)
      VALUES (p_room_id, extensions.crypt(v_code, extensions.gen_salt('bf', 10)));
  END LOOP;

  -- Reset confirmed flag — user must re-confirm.
  UPDATE public.rooms SET recovery_codes_confirmed = false WHERE id = p_room_id;

  RETURN v_codes;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_recovery_codes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_recovery_codes(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: confirm_recovery_codes_saved(p_room_id, p_code)
-- User types one code back to prove they saved them. If it matches an
-- unused code, sets recovery_codes_confirmed = true. Does NOT consume
-- the code (it is still available for recovery).
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.confirm_recovery_codes_saved(p_room_id text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.polaris_recovery_codes
    WHERE room_id = p_room_id
      AND used_at IS NULL
      AND extensions.crypt(p_code, code_hash) = code_hash
  ) THEN
    UPDATE public.rooms SET recovery_codes_confirmed = true WHERE id = p_room_id;
    RETURN true;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_recovery_codes_saved(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_recovery_codes_saved(text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: use_recovery_code(p_room_id, p_code)
-- Verifies a recovery code and marks it used. Works immediately (no
-- delay). Records an alert. Returns the room ID on success so the
-- caller can proceed with recovery.
-- SECURITY: This is the immediate recovery path. The 24h delay does
-- NOT apply here — only to the recovery phrase path.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.use_recovery_code(p_room_id text, p_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_match uuid;
BEGIN
  IF p_code IS NULL OR length(p_code) = 0 THEN RETURN NULL; END IF;

  SELECT id INTO v_match FROM public.polaris_recovery_codes
    WHERE room_id = p_room_id
      AND used_at IS NULL
      AND extensions.crypt(p_code, code_hash) = code_hash
    LIMIT 1;

  IF v_match IS NULL THEN RETURN NULL; END IF;

  -- Mark the code as used (one-time).
  UPDATE public.polaris_recovery_codes SET used_at = now() WHERE id = v_match;

  -- Record the alert.
  INSERT INTO public.polaris_recovery_alerts (room_id, method, status)
    VALUES (p_room_id, 'code', 'completed');

  RETURN p_room_id;
END;
$$;
REVOKE ALL ON FUNCTION public.use_recovery_code(text, text) FROM PUBLIC, anon;
-- NOTE: This function is callable without auth (recovery path).
-- It does not check auth.uid() — the caller may not be logged in.
GRANT EXECUTE ON FUNCTION public.use_recovery_code(text, text) TO authenticated, anon;

-- ═══════════════════════════════════════════════════════════════════
-- G7: start_phrase_recovery dropped — replaced by reclaim_admin (which
-- creates the same pending alert with 24h delay when the flag is ON).
-- ═══════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════
-- H-4: cancel_recovery(p_alert_id)
-- G5: Cancels ALL pending recovery alerts for the room + burns the
-- recovery phrase. Only the room admin can do this.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.cancel_recovery(p_alert_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_room_id text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- G5: Find the room for this alert and verify the caller is the admin.
  SELECT a.room_id INTO v_room_id
    FROM public.polaris_recovery_alerts a
    JOIN public.rooms r ON r.id = a.room_id
    WHERE a.id = p_alert_id AND r.admin_user_id = auth.uid();
  IF v_room_id IS NULL THEN RETURN false; END IF;

  -- G5: Cancel ALL pending alerts for this room (not just one).
  UPDATE public.polaris_recovery_alerts
    SET status = 'cancelled'
    WHERE room_id = v_room_id AND status = 'pending';

  -- G5: Burn the recovery phrase so the attacker can't try again.
  -- Recovery codes are untouched (separate table).
  UPDATE public.rooms
    SET admin_recovery_hash = NULL
    WHERE id = v_room_id AND admin_user_id = auth.uid();

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_recovery(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_recovery(uuid) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- H-4: list_recovery_alerts(p_room_id)
-- Returns pending and recent recovery alerts so the admin can see and
-- cancel them. Only the room admin can call this.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.list_recovery_alerts(p_room_id text)
RETURNS TABLE(id uuid, method text, status text, created_at timestamptz, completes_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT a.id, a.method, a.status, a.created_at, a.completes_at
    FROM public.polaris_recovery_alerts a
    WHERE a.room_id = p_room_id
      AND (a.status = 'pending' OR a.created_at > now() - interval '7 days')
    ORDER BY a.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.list_recovery_alerts(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_recovery_alerts(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: start_admin_session(p_room_id)
-- Creates a new admin session with an 8h absolute expiry. Returns the
-- session UUID. Idle timeout (20 min) is checked by touch_admin_session.
-- Only the room admin can start a session.
-- NOTE: Timeouts are NOT enforced until recovery_codes_confirmed = true.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.start_admin_session(p_room_id text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;
  -- End any previous active session for this user+room.
  UPDATE public.polaris_admin_sessions SET ended_at = now()
    WHERE room_id = p_room_id AND user_id = auth.uid() AND ended_at IS NULL;

  INSERT INTO public.polaris_admin_sessions (room_id, user_id, expires_at)
    VALUES (p_room_id, auth.uid(), now() + interval '8 hours')
    RETURNING id INTO v_session;
  RETURN v_session;
END;
$$;
REVOKE ALL ON FUNCTION public.start_admin_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_admin_session(text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: touch_admin_session(p_session_id)
-- Updates last_active_at and checks timeouts. Returns 'active',
-- 'expired_idle', 'expired_absolute', or 'ended'.
-- Idle timeout is 20 min. Only enforced if recovery_codes_confirmed.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.touch_admin_session(p_session_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row record;
  v_confirmed boolean;
BEGIN
  SELECT * INTO v_row FROM public.polaris_admin_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RETURN 'ended'; END IF;
  IF v_row.ended_at IS NOT NULL THEN RETURN 'ended'; END IF;
  IF v_row.user_id != auth.uid() THEN RETURN 'ended'; END IF;

  -- Absolute expiry always applies.
  IF now() > v_row.expires_at THEN
    UPDATE public.polaris_admin_sessions SET ended_at = now() WHERE id = p_session_id;
    RETURN 'expired_absolute';
  END IF;

  -- Idle timeout only if recovery codes confirmed.
  SELECT recovery_codes_confirmed INTO v_confirmed FROM public.rooms WHERE id = v_row.room_id;
  IF v_confirmed AND now() - v_row.last_active_at > interval '20 minutes' THEN
    UPDATE public.polaris_admin_sessions SET ended_at = now() WHERE id = p_session_id;
    RETURN 'expired_idle';
  END IF;

  UPDATE public.polaris_admin_sessions SET last_active_at = now() WHERE id = p_session_id;
  RETURN 'active';
END;
$$;
REVOKE ALL ON FUNCTION public.touch_admin_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_admin_session(uuid) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-2: end_admin_session(p_session_id)
-- Ends the session (Log Off). Only the session owner can end it.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.end_admin_session(p_session_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  UPDATE public.polaris_admin_sessions
    SET ended_at = now()
    WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.end_admin_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_admin_session(uuid) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-3: record_step_up(p_session_id, p_tier, p_code)
-- Records that Key B was verified for this session. 'sensitive' sets
-- step_up_at; 'critical' sets critical_step_up_at. The TOTP code is
-- verified inside this function (replay-protected) — the caller does
-- NOT verify separately.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.record_step_up(p_session_id uuid, p_tier text, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_room_id text;
  v_secret text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF p_code IS NULL OR length(p_code) = 0 THEN RETURN false; END IF;

  -- Look up the session (must belong to the caller and be active).
  SELECT room_id INTO v_room_id FROM public.polaris_admin_sessions
    WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  IF v_room_id IS NULL THEN RETURN false; END IF;

  -- Get the room's TOTP secret.
  SELECT totp_secret INTO v_secret FROM public.rooms WHERE id = v_room_id;
  IF v_secret IS NULL THEN RETURN false; END IF;

  -- Verify the code inside SQL (replay-protected).
  IF NOT public.verify_totp_code(v_secret, p_code) THEN
    RETURN false;
  END IF;

  IF p_tier = 'sensitive' THEN
    UPDATE public.polaris_admin_sessions
      SET step_up_at = now(), last_active_at = now()
      WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  ELSIF p_tier = 'critical' THEN
    UPDATE public.polaris_admin_sessions
      SET step_up_at = now(), critical_step_up_at = now(), last_active_at = now()
      WHERE id = p_session_id AND user_id = auth.uid() AND ended_at IS NULL;
  ELSE
    RETURN false;
  END IF;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.record_step_up(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_step_up(uuid, text, text) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- O-3: check_step_up(p_session_id, p_tier)
-- Returns true if the step-up for the given tier is still valid
-- (within last 5 minutes). Returns false if expired or no session.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.check_step_up(p_session_id uuid, p_tier text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row record;
BEGIN
  SELECT * INTO v_row FROM public.polaris_admin_sessions WHERE id = p_session_id;
  IF NOT FOUND OR v_row.ended_at IS NOT NULL OR v_row.user_id != auth.uid() THEN
    RETURN false;
  END IF;
  IF p_tier = 'sensitive' THEN
    RETURN v_row.step_up_at IS NOT NULL AND now() - v_row.step_up_at < interval '5 minutes';
  ELSIF p_tier = 'critical' THEN
    RETURN v_row.critical_step_up_at IS NOT NULL AND now() - v_row.critical_step_up_at < interval '5 minutes';
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.check_step_up(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_step_up(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ═══════════════════════════════════════════════════════════════
-- [24/24] 20270105000000_batch8_l2_missing_functions.sql
-- ═══════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════
-- [24/24] rls_auto_enable event trigger (not in any migration file)
-- This function + event trigger were created directly on the live DB
-- to auto-enable RLS on any new table created in the public schema.
-- Captured from the live schema during the B-4 squash.
-- ═══════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
RETURNS event_trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
      RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

-- Event triggers require superuser privileges and may not be available
-- in all environments (e.g. PGlite). Wrap in a check.
DO $do$
BEGIN
  IF current_user = 'postgres' OR has_database_privilege(current_database(), 'CREATE') THEN
    -- Drop existing trigger if present (idempotent), then create.
    DROP EVENT TRIGGER IF EXISTS ensure_rls;
    CREATE EVENT TRIGGER ensure_rls
      ON ddl_command_end
      EXECUTE FUNCTION public.rls_auto_enable();
  END IF;
EXCEPTION
  WHEN insufficient_privilege OR feature_not_supported THEN
    RAISE LOG 'rls_auto_enable: event trigger not supported in this environment';
END
$do$;

-- ═══════════════════════════════════════════════════════════════
-- BASELINE FIX: TOTP digit counts (batch7_polaris_hardening regression)
-- ═══════════════════════════════════════════════════════════════
-- The batch7_polaris_hardening migration added replay protection to
-- verify_identity_totp and verify_totp_code but accidentally reverted
-- the digit counts that digit_swap had set:
--   verify_identity_totp: was 8 digits, should be 5 (Key A)
--   verify_totp_code:     was 6 digits, should be 8 (Key B)
--
-- The batch7 section above has been corrected to use the right digit
-- counts (identity=5, password=8) while preserving the replay protection.
-- This matches the digit_swap spec, the client code (PolarisDashboard), and
-- the test suite. The live DB still has the buggy 8/6 versions and needs a
-- separate corrective migration (tracked outside B-4).

-- ═══════════════════════════════════════════════════════════════
-- BATCH 9: M-4 / M-7 / M-8 / M-10 — crypto integrity + IP rate limits
-- ═══════════════════════════════════════════════════════════════
-- M-7:  Message sender signatures (ECDSA) — sender_signature column on
--       messages, signed by the sender's ECDSA private key.
-- M-8:  Non-extractable private keys in IndexedDB (not localStorage);
--       ECDSA signing key pairs; distribution signatures on key packages
--       so recipients can verify the admin's identity (item 32).
-- M-10: IP-based rate limiting for join_room and anonymous session creation
--       (item 14: per-user UUID limits are bypassed by new anon sessions).
-- M-4:  CAPTCHA gate for anonymous sign-in (token verification table).
-- Item 33: IP-based room bans so banned users can't bypass by creating a
--       new anonymous session.

-- M-7: sender_signature column already added to messages table above.
-- M-8: signing_public_key column already added to user_public_keys.
-- M-8: distribution_signature column already added to key_packages.
-- M-8: distribute_key_packages already updated to store distribution_signature.

-- ── Helper: extract client IP from Supabase request headers ──────────
CREATE OR REPLACE FUNCTION public.get_client_ip()
RETURNS inet
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(split_part(
    current_setting('request.headers', true)::json->>'x-forwarded-for',
    ',', 1
  ), '')::inet
$$;
REVOKE ALL ON FUNCTION public.get_client_ip() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_ip() TO authenticated;

-- ── IP rate limiting table ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ip_rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_address inet NOT NULL,
  action text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ip_rate_limits_ip_action_time_idx
  ON public.ip_rate_limits (ip_address, action, attempted_at DESC);
ALTER TABLE public.ip_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ip_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ip_rate_limits TO service_role;

-- ── IP-based room bans (item 33) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.room_ip_bans (
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  ip_address inet NOT NULL,
  banned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, ip_address)
);
ALTER TABLE public.room_ip_bans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.room_ip_bans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.room_ip_bans TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.room_ip_bans TO service_role;
CREATE POLICY ipbans_select_admin ON public.room_ip_bans FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rooms WHERE id = room_id AND admin_user_id = auth.uid()));

-- ── Record join IP in room_members ───────────────────────────────────
ALTER TABLE public.room_members ADD COLUMN IF NOT EXISTS join_ip inet;

-- ── Rate-limit check helper ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.check_ip_rate_limit(
  p_action text,
  p_max integer DEFAULT 10,
  p_window_minutes integer DEFAULT 10
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ip inet;
BEGIN
  v_ip := public.get_client_ip();
  IF v_ip IS NULL THEN RETURN true; END IF;
  IF (SELECT count(*) FROM public.ip_rate_limits
      WHERE ip_address = v_ip AND action = p_action
      AND attempted_at > now() - (p_window_minutes || ' minutes')::interval) >= p_max THEN
    RETURN false;
  END IF;
  INSERT INTO public.ip_rate_limits (ip_address, action) VALUES (v_ip, p_action);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.check_ip_rate_limit(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_ip_rate_limit(text, integer, integer) TO authenticated;

-- ── Anonymous session pre-check (M-10) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.can_create_anon_session()
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN public.check_ip_rate_limit('anon_session', 5, 15);
END;
$$;
REVOKE ALL ON FUNCTION public.can_create_anon_session() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_create_anon_session() TO authenticated;

-- ── Update kick_room_member to also ban IP (item 33) ─────────────────
CREATE OR REPLACE FUNCTION public.kick_room_member(p_room_id text, p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ip inet;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  IF p_user_id = auth.uid() THEN RETURN false; END IF;
  SELECT join_ip INTO v_ip FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  INSERT INTO public.room_bans (room_id, user_id) VALUES (p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;
  IF v_ip IS NOT NULL THEN
    INSERT INTO public.room_ip_bans (room_id, ip_address) VALUES (p_room_id, v_ip)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.kick_room_member(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kick_room_member(text, uuid) TO authenticated;

-- ── Update join_room: IP rate limit + IP ban check + record join IP ──
-- ── resolve_room_by_code: room_code → internal id helper ──────────
CREATE OR REPLACE FUNCTION public.resolve_room_by_code(p_code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT id FROM public.rooms WHERE room_code = upper(trim(p_code)) LIMIT 1
$$;
GRANT EXECUTE ON FUNCTION public.resolve_room_by_code(text) TO anon, authenticated;

-- ── verify_room_password: lightweight password check (no side effects) ─
CREATE OR REPLACE FUNCTION public.verify_room_password(p_room_id text, p_password text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actual_id text;
  v_hash text;
BEGIN
  v_actual_id := public.resolve_room_by_code(p_room_id);
  IF v_actual_id IS NULL THEN
    v_actual_id := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  END IF;
  SELECT password_hash INTO v_hash FROM public.rooms WHERE id = v_actual_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_hash IS NULL THEN RETURN true; END IF;
  RETURN extensions.crypt(p_password, v_hash) = v_hash;
END;
$$;
GRANT EXECUTE ON FUNCTION public.verify_room_password(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reclaim_admin(p_room_id text, p_recovery_phrase text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  old_admin uuid;
  v_actual_id text;
  v_code_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;

  -- NEW: Try room_code first.
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
    SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
      FROM public.rooms WHERE id = v_actual_id FOR UPDATE;
  ELSE
    -- Fall back to existing id-based resolution.
    SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
      FROM public.rooms WHERE id = v_input FOR UPDATE;

    IF FOUND THEN
      v_actual_id := v_input;
    ELSE
      v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
      IF v_actual_id IS NULL THEN
        RETURN NULL;
      END IF;
      SELECT admin_recovery_hash, admin_user_id INTO v_hash, old_admin
        FROM public.rooms WHERE id = v_actual_id FOR UPDATE;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;
    END IF;
  END IF;

  -- Rate limit
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- Recovery phrase check — NO TOTP CHECK (recovery is the safety valve).
  IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  UPDATE public.rooms SET admin_user_id = auth.uid() WHERE id = v_actual_id;
  DELETE FROM public.room_members WHERE room_id = v_actual_id AND user_id = old_admin;
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_actual_id, auth.uid()) ON CONFLICT DO NOTHING;
  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.reclaim_admin(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclaim_admin(text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_room(p_room_id text, p_password text, p_totp_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input text := trim(both '-' from lower(regexp_replace(trim(p_room_id), '[^a-zA-Z0-9]+', '-', 'g')));
  v_hash text;
  v_totp text;
  v_identity_totp text;
  v_actual_id text;
  v_suffix text;
  v_ip inet;
  v_code_id text;
BEGIN
  IF auth.uid() IS NULL OR v_input IS NULL THEN RETURN NULL; END IF;
  v_ip := public.get_client_ip();

  -- M-10: IP-based rate limit (15 join attempts / 10 min per IP)
  IF v_ip IS NOT NULL AND NOT public.check_ip_rate_limit('join_room', 15, 10) THEN
    RETURN NULL;
  END IF;

  -- NEW: Try room_code first (room_code is the user-facing Room ID).
  v_code_id := public.resolve_room_by_code(p_room_id);
  IF v_code_id IS NOT NULL THEN
    v_actual_id := v_code_id;
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_actual_id;
    -- Joining by room_code bypasses identity TOTP suffix requirement
    -- (the room_code itself is the secret shared in the invite).
    v_suffix := NULL;
  ELSE
    -- Fall back to existing id-based resolution (backward compat).
    SELECT password_hash, totp_secret, identity_totp_secret
      INTO v_hash, v_totp, v_identity_totp
      FROM public.rooms WHERE id = v_input;

    IF FOUND THEN
      v_actual_id := v_input;
      IF v_identity_totp IS NOT NULL THEN
        IF (SELECT count(*) FROM public.auth_attempts
            WHERE room_id = v_actual_id AND user_id = auth.uid()
            AND attempted_at > now() - interval '10 minutes') >= 10 THEN
          RETURN NULL;
        END IF;
        INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
    ELSE
      v_actual_id := substring(v_input from '^(.+)-[0-9]{5}$');
      IF v_actual_id IS NULL THEN
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
      v_suffix := substring(v_input from '[0-9]{5}$');
      SELECT password_hash, totp_secret, identity_totp_secret
        INTO v_hash, v_totp, v_identity_totp
        FROM public.rooms WHERE id = v_actual_id;
      IF NOT FOUND THEN
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
      IF v_identity_totp IS NULL THEN
        PERFORM extensions.crypt(p_password, extensions.gen_salt('bf'));
        RETURN NULL;
      END IF;
    END IF;
  END IF;

  -- Per-caller rate limit
  IF (SELECT count(*) FROM public.auth_attempts
      WHERE room_id = v_actual_id AND user_id = auth.uid()
      AND attempted_at > now() - interval '10 minutes') >= 10 THEN
    RETURN NULL;
  END IF;

  -- Banned users cannot rejoin (by user_id)
  IF EXISTS (SELECT 1 FROM public.room_bans WHERE room_id = v_actual_id AND user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;

  -- Item 33: Banned IPs cannot rejoin
  IF v_ip IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.room_ip_bans WHERE room_id = v_actual_id AND ip_address = v_ip
  ) THEN
    RETURN NULL;
  END IF;

  -- KEY A: Verify identity suffix (TOTP) — only for id-based joins
  IF v_suffix IS NOT NULL AND v_identity_totp IS NOT NULL THEN
    IF NOT public.verify_identity_totp(v_identity_totp, v_suffix) THEN
      INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
      RETURN NULL;
    END IF;
  END IF;

  -- Static password check
  IF v_hash IS NOT NULL
      AND extensions.crypt(p_password, v_hash) IS DISTINCT FROM v_hash THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- KEY B: Password TOTP check
  IF v_totp IS NOT NULL AND NOT public.verify_totp_code(v_totp, p_totp_code) THEN
    INSERT INTO public.auth_attempts (room_id, user_id) VALUES (v_actual_id, auth.uid());
    RETURN NULL;
  END IF;

  -- Record join IP and add membership
  INSERT INTO public.room_members (room_id, user_id, join_ip)
  VALUES (v_actual_id, auth.uid(), v_ip)
  ON CONFLICT (room_id, user_id) DO UPDATE SET join_ip = EXCLUDED.join_ip;
  RETURN v_actual_id;
END;
$$;
REVOKE ALL ON FUNCTION public.join_room(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room(text, text, text) TO authenticated;

-- ── Unban IP (admin can lift an IP ban) ──────────────────────────────
CREATE OR REPLACE FUNCTION public.unban_room_ip(p_room_id text, p_ip_address inet) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  DELETE FROM public.room_ip_bans WHERE room_id = p_room_id AND ip_address = p_ip_address;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.unban_room_ip(text, inet) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unban_room_ip(text, inet) TO authenticated;

-- ── List IP bans for a room (admin view) ────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_list_ip_bans(p_room_id text)
RETURNS TABLE (ip_address inet, banned_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT b.ip_address, b.banned_at FROM public.room_ip_bans b WHERE b.room_id = p_room_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_list_ip_bans(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_ip_bans(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

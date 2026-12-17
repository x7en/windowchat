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

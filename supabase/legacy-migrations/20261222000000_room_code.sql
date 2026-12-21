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
  VALUES (v_id, p_name, v_code, auth.uid(), auth.uid()::text,
          extensions.crypt(nullif(p_password, ''), extensions.gen_salt('bf')),
          extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf')),
          p_encryption_enabled, p_encryption_enabled);
  INSERT INTO public.room_members (room_id, user_id) VALUES (v_id, auth.uid());
  RETURN jsonb_build_object('id', v_id, 'room_code', v_code);
END;
$$;

REVOKE ALL ON FUNCTION public.create_room(text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_room(text, text, text, boolean) TO authenticated;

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

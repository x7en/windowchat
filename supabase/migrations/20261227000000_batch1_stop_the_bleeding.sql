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

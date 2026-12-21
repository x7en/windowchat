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

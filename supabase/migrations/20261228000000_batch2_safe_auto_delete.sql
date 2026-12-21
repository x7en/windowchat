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
REVOKE ALL ON public.site_admin_audit FROM PUBLIC, anon;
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

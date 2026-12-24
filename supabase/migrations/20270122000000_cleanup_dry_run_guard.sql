-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: cleanup_dry_run_guard (Batch B5)
-- Purpose:   When the enforce_cleanup_dry_run flag is ON (from B0), running
--            cleanup_inactive_users with p_dry_run = false requires a valid
--            critical step-up. Without it, the function silently downgrades
--            to dry_run = true (the caller sees dry_run = true in the result).
--
--            With the flag OFF, behavior is exactly as today.
--
-- Safe to run twice:  YES. CREATE OR REPLACE is idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT proname FROM pg_proc WHERE proname = 'cleanup_inactive_users';
--   -- Expected: exists
--
-- After running (flag OFF, no behavior change):
--   SELECT public.cleanup_inactive_users(90, false);  -- works as before
--
-- After running + flag ON:
--   UPDATE public.polaris_security_flags SET enforce_cleanup_dry_run = true;
--   SELECT public.cleanup_inactive_users(90, false);  -- silently downgraded to dry run
--   SELECT public.cleanup_inactive_users(90, false, '<session_id_with_critical_step_up>');
--   -- works if the session has a valid critical step-up
--
-- How to undo:  Re-create the old version from the baseline (git history).
--               Or: UPDATE polaris_security_flags SET enforce_cleanup_dry_run = false.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.cleanup_inactive_users(
  p_days integer DEFAULT 90,
  p_dry_run boolean DEFAULT true,
  p_session_id uuid DEFAULT NULL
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
  v_actual_dry_run boolean := p_dry_run;
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT public.is_site_admin_user() THEN RETURN; END IF;
  IF p_days < 30 THEN RAISE EXCEPTION 'Minimum inactivity period is 30 days'; END IF;

  -- B5: If the flag is ON and the caller wants to actually delete (dry_run = false),
  -- require a valid critical step-up. If none, silently downgrade to dry run.
  IF NOT p_dry_run AND public.security_flag('enforce_cleanup_dry_run') THEN
    IF p_session_id IS NULL OR NOT public.check_step_up(p_session_id, 'critical') THEN
      v_actual_dry_run := true;  -- force dry run
    END IF;
  END IF;

  -- ── Phase 1: Mark inactive users for quarantine ────────────────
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
  IF NOT v_actual_dry_run THEN
    FOR v_user, v_tag IN
      SELECT p.user_id, p.user_tag
      FROM public.profiles p
      WHERE p.prevent_deletion = false
        AND p.pending_deletion_at IS NOT NULL
        AND p.pending_deletion_at < now() - interval '14 days'
        AND p.last_active_at < now() - (p_days || ' days')::interval
    LOOP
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

    -- ── Phase 3: Orphaned auth.users ──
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
    CASE WHEN v_actual_dry_run THEN 'cleanup_dry_run' ELSE 'cleanup_executed' END,
    auth.uid(),
    v_deleted,
    v_ids,
    jsonb_build_object(
      'days', p_days,
      'marked', v_marked,
      'recycled_tags', v_tags
    )
  );

  RETURN QUERY SELECT v_deleted, v_tags, v_marked, v_actual_dry_run;
END;
$$;
REVOKE ALL ON FUNCTION public.cleanup_inactive_users(integer, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cleanup_inactive_users(integer, boolean, uuid) TO authenticated;

-- Drop old signatures so callers can't reach the unsafe version.
DROP FUNCTION IF EXISTS public.cleanup_inactive_users(integer, boolean);
DROP FUNCTION IF EXISTS public.cleanup_inactive_users(integer);

NOTIFY pgrst, 'reload schema';

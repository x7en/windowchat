-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: drop_old_set_room_recovery_phrase (Batch G2)
-- Purpose:   The POLARIS screen was calling the old unguarded
--            set_room_recovery_phrase, which has no session/step-up checks.
--            The guarded set_recovery_phrase (added in B1+B2 migration
--            20270123) is the correct function to call.
--
--            The frontend now calls set_recovery_phrase. This migration
--            drops the old set_room_recovery_phrase so it can't be used
--            to bypass the guards.
--
-- Safe to run twice:  YES. DROP FUNCTION IF EXISTS is idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT proname FROM pg_proc WHERE proname = 'set_room_recovery_phrase';
--   -- Expected: 1 row (the old unguarded function)
--
-- After running:
--   SELECT proname FROM pg_proc WHERE proname = 'set_room_recovery_phrase';
--   -- Expected: 0 rows (dropped)
--
--   SELECT proname FROM pg_proc WHERE proname = 'set_recovery_phrase';
--   -- Expected: 1 row (the guarded function, from B1+B2)
--
-- How to undo:  Re-create set_room_recovery_phrase from git history.
--               Or: the frontend now calls set_recovery_phrase, so the
--               old function is unused even if re-created.
-- ─────────────────────────────────────────────────────────────────────────────

-- Drop the old unguarded function. CASCADE removes any dependent grants.
DROP FUNCTION IF EXISTS public.set_room_recovery_phrase(text, text) CASCADE;

-- G2: Re-create set_recovery_phrase with the length check that the old
-- set_room_recovery_phrase had (min 8 chars). The B1+B2 migration added
-- session/step-up guards but omitted the length validation.
CREATE OR REPLACE FUNCTION public.set_recovery_phrase(p_room_id text, p_recovery_phrase text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF p_recovery_phrase IS NULL OR length(p_recovery_phrase) < 8 THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN false;
  END IF;
  IF NOT public.has_active_admin_session(p_room_id) THEN RETURN false; END IF;
  IF NOT public.has_step_up(p_room_id, 'critical') THEN RETURN false; END IF;
  UPDATE public.rooms SET admin_recovery_hash = extensions.crypt(p_recovery_phrase, extensions.gen_salt('bf', 10))
    WHERE id = p_room_id AND admin_user_id = auth.uid();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.set_recovery_phrase(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recovery_phrase(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

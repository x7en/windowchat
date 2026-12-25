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

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: tighten_table_permissions (Batch D2)
-- Purpose:   Four tables (site_admin_audit, polaris_recovery_codes,
--            polaris_recovery_alerts, polaris_admin_sessions) had REVOKE ALL
--            from PUBLIC and anon but NOT from authenticated. Supabase's
--            default privileges give authenticated INSERT/UPDATE/DELETE on
--            all tables, so these tables had broad write access that RLS
--            blocked today but one mistaken policy would expose.
--
--            This migration adds authenticated to the REVOKE list and
--            re-grants only the specific privileges each table needs.
--
-- Safe to run twice:  YES. REVOKE and GRANT are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running, verify excess privileges:
--   SELECT has_table_privilege('authenticated', 'public.site_admin_audit', 'INSERT');
--   -- Expected: true (excess from default privileges) — this is the problem
--
-- After running, verify:
--   SELECT has_table_privilege('authenticated', 'public.site_admin_audit', 'INSERT');
--   -- Expected: false
--   SELECT has_table_privilege('authenticated', 'public.site_admin_audit', 'SELECT');
--   -- Expected: true
--
-- How to undo:  Re-grant the old privileges. The old GRANT statements are:
--   GRANT SELECT ON public.site_admin_audit TO authenticated;
--   GRANT SELECT, DELETE ON public.polaris_recovery_codes TO authenticated;
--   GRANT SELECT ON public.polaris_recovery_alerts TO authenticated;
--   GRANT SELECT, INSERT, UPDATE ON public.polaris_admin_sessions TO authenticated;
-- (These are unchanged — the fix only removes the excess default privileges.)
-- ─────────────────────────────────────────────────────────────────────────────

-- site_admin_audit: read-only for authenticated (audit log display).
REVOKE ALL ON public.site_admin_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.site_admin_audit TO authenticated;
GRANT ALL ON public.site_admin_audit TO service_role;

-- polaris_recovery_codes: read and delete (burn) for authenticated.
REVOKE ALL ON public.polaris_recovery_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.polaris_recovery_codes TO authenticated;
GRANT ALL ON public.polaris_recovery_codes TO service_role;

-- polaris_recovery_alerts: read-only for authenticated (alert display).
REVOKE ALL ON public.polaris_recovery_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.polaris_recovery_alerts TO authenticated;
GRANT ALL ON public.polaris_recovery_alerts TO service_role;

-- polaris_admin_sessions: read, insert, update for authenticated.
-- Note: F3 (Batch B) will further restrict INSERT/UPDATE to SECURITY DEFINER
-- functions only. For now, we only remove the excess default DELETE privilege.
REVOKE ALL ON public.polaris_admin_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.polaris_admin_sessions TO authenticated;
GRANT ALL ON public.polaris_admin_sessions TO service_role;

NOTIFY pgrst, 'reload schema';

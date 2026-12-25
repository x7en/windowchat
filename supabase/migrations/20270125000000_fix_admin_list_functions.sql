-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: fix_admin_list_functions (Batch G4)
-- Purpose:   Three admin list functions crash with "column reference is
--            ambiguous" because their RETURNS TABLE column names match
--            the column names in their own queries. PL/pgSQL cannot tell
--            whether "id" means the output column or the table column.
--
--            Fix: give every column a table alias (t.column_name) so the
--            query is unambiguous. Keep the output column names (the
--            dashboard and types.ts use them).
--
--            Also fixes admin_list_ip_bans which was recreated by the C1
--            migration (20270118) with the same bug in its new form.
--
-- Safe to run twice:  YES. CREATE OR REPLACE is idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT public.list_recovery_alerts('test');  -- crashes with "ambiguous"
--
-- After running:
--   SELECT public.list_recovery_alerts('test');  -- returns rows (or empty)
--
-- How to undo:  Re-create the old versions from git history.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- G4: list_recovery_alerts — alias all columns
-- ════════════════════════════════════════════════════════════════════════════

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

-- ════════════════════════════════════════════════════════════════════════════
-- G4: admin_list_ip_bans — alias all columns (C1 version with ip_hash)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.admin_list_ip_bans(p_room_id text)
RETURNS TABLE (ip_hash text, banned_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room_id AND r.admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT b.ip_hash, b.banned_at, b.expires_at
    FROM public.room_ip_bans b
    WHERE b.room_id = p_room_id AND b.expires_at > now();
END;
$$;
REVOKE ALL ON FUNCTION public.admin_list_ip_bans(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_ip_bans(text) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G4: admin_key_package_status — alias all columns
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.admin_key_package_status(p_room_id text, p_key_version text)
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

NOTIFY pgrst, 'reload schema';

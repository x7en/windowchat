-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: ip_header_diagnostic (Batch G9)
-- Purpose:   get_client_ip trusts the LAST x-forwarded-for entry, which may
--            be a shared proxy (e.g. Supabase's load balancer) rather than
--            the real client. This migration:
--              1. Makes the XFF position configurable via app_settings.
--              2. Adds admin_get_client_ip_diag() — a diagnostic function
--                 that shows the full XFF header and which IP is selected.
--              3. Adds a safety net: if the selected IP is a private/
--                 loopback address, fall back to the previous entry.
--
-- Safe to run twice:  YES. All statements are idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--
-- Before running:
--   SELECT value FROM public.app_settings WHERE key = 'xff_position';
--   -- Expected: no row (defaults to 'last')
--
-- After running:
--   SELECT value FROM public.app_settings WHERE key = 'xff_position';
--   -- Expected: 'last' (default, or 'first'/'second' if owner changed it)
--
--   SELECT public.admin_get_client_ip_diag();
--   -- Returns the full XFF header, the selected IP, and all parts.
--
-- How to undo:  DELETE FROM app_settings WHERE key = 'xff_position';
--               DROP FUNCTION admin_get_client_ip_diag;
--               Re-create old get_client_ip from git history.
-- ─────────────────────────────────────────────────────────────────────────────

-- ════════════════════════════════════════════════════════════════════════════
-- G9: Add xff_position setting (default: 'last')
-- ════════════════════════════════════════════════════════════════════════════
-- Values: 'last' (default, platform proxy appends real IP)
--         'first' (client sets the first value — use for direct connections)
--         'second', 'third', etc. (for chained proxies)

INSERT INTO public.app_settings (key, value)
  VALUES ('xff_position', 'last')
  ON CONFLICT (key) DO NOTHING;

-- ════════════════════════════════════════════════════════════════════════════
-- G9: Helper — is_private_ip(text) returns true for private/loopback ranges
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.is_private_ip(p_ip text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_inet inet;
BEGIN
  BEGIN
    v_inet := p_ip::inet;
  EXCEPTION WHEN OTHERS THEN
    RETURN false;
  END;
  -- 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, ::1/128
  RETURN v_inet <<= '10.0.0.0/8'::inet
      OR v_inet <<= '172.16.0.0/12'::inet
      OR v_inet <<= '192.168.0.0/16'::inet
      OR v_inet <<= '127.0.0.0/8'::inet
      OR v_inet <<= '::1/128'::inet;
END;
$$;
REVOKE ALL ON FUNCTION public.is_private_ip(text) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G9: get_client_ip — configurable position + private-IP safety net
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.get_client_ip()
RETURNS inet
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_header text;
  v_parts text[];
  v_ip text;
  v_position text;
  v_idx integer;
  i integer;
BEGIN
  BEGIN
    v_header := current_setting('request.headers', true)::json->>'x-forwarded-for';
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  IF v_header IS NULL OR v_header = '' THEN
    RETURN NULL;
  END IF;

  v_parts := string_to_array(trim(v_header), ',');

  -- G9: Configurable position. Default: 'last'.
  SELECT value INTO v_position FROM public.app_settings WHERE key = 'xff_position';
  IF v_position IS NULL THEN
    v_position := 'last';
  END IF;

  IF v_position = 'first' THEN
    v_idx := 1;
  ELSIF v_position = 'second' THEN
    v_idx := 2;
  ELSIF v_position = 'third' THEN
    v_idx := 3;
  ELSE
    -- 'last' or any other value → use the last entry.
    v_idx := array_length(v_parts, 1);
  END IF;

  IF v_idx < 1 OR v_idx > array_length(v_parts, 1) THEN
    v_idx := array_length(v_parts, 1);
  END IF;

  v_ip := trim(v_parts[v_idx]);

  -- G9: Safety net — if the selected IP is private/loopback, walk
  -- backwards to find the first public IP. This handles shared proxies
  -- where the last entry is the internal load balancer.
  IF public.is_private_ip(v_ip) THEN
    i := v_idx - 1;
    WHILE i >= 1 LOOP
      v_ip := trim(v_parts[i]);
      IF v_ip <> '' AND NOT public.is_private_ip(v_ip) THEN
        EXIT;
      END IF;
      i := i - 1;
    END LOOP;
    -- If we didn't find a public IP, use whatever we have.
    IF i < 1 THEN
      v_ip := trim(v_parts[array_length(v_parts, 1)]);
    END IF;
  END IF;

  BEGIN
    RETURN NULLIF(v_ip, '')::inet;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
END;
$$;
REVOKE ALL ON FUNCTION public.get_client_ip() FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- G9: admin_get_client_ip_diag — diagnostic function for admins
-- ════════════════════════════════════════════════════════════════════════════
-- Returns the full XFF header, all parts, the configured position, and
-- the selected IP. Helps the owner diagnose which XFF entry is the real
-- client IP and adjust xff_position if needed.

CREATE OR REPLACE FUNCTION public.admin_get_client_ip_diag()
RETURNS TABLE(
  xff_header text,
  xff_parts text[],
  xff_position text,
  selected_ip text,
  is_private boolean,
  detected_ip inet
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_header text;
  v_parts text[];
  v_position text;
  v_ip inet;
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT public.is_site_admin_user() THEN RETURN; END IF;

  BEGIN
    v_header := current_setting('request.headers', true)::json->>'x-forwarded-for';
  EXCEPTION WHEN OTHERS THEN
    v_header := NULL;
  END;

  IF v_header IS NULL OR v_header = '' THEN
    RETURN NEXT;
    RETURN;
  END IF;

  v_parts := string_to_array(trim(v_header), ',');
  -- Trim each part.
  SELECT array_agg(trim(part)) INTO v_parts FROM unnest(v_parts) AS part;

  SELECT value INTO v_position FROM public.app_settings WHERE key = 'xff_position';
  IF v_position IS NULL THEN
    v_position := 'last';
  END IF;

  v_ip := public.get_client_ip();

  RETURN QUERY
    SELECT
      v_header,
      v_parts,
      v_position,
      COALESCE(v_ip::text, ''),
      public.is_private_ip(COALESCE(v_ip::text, '0.0.0.0')),
      v_ip;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_client_ip_diag() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_client_ip_diag() TO authenticated;

NOTIFY pgrst, 'reload schema';

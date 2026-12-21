-- Profile enrichment: custom status, online/last-seen, theme color.
--
-- Adds columns to public.profiles for three new features:
--   1. Custom status message (Away, Busy, In a meeting, BRB, + custom)
--   2. Online / last-seen indicator with privacy controls
--   3. Profile theme color
--
-- All columns are nullable so existing profiles continue to work.

BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS status_set_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS hide_presence boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS theme_color text;

-- ── Presence ping function ───────────────────────────────────────────
-- Called by the client every ~30 seconds while the chat is open.
-- Only updates last_seen_at if the user hasn't hidden their presence.
CREATE OR REPLACE FUNCTION public.update_presence()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  UPDATE public.profiles
    SET last_seen_at = CASE WHEN hide_presence THEN last_seen_at ELSE now() END
    WHERE user_id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.update_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_presence() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

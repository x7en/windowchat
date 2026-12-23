-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: remove_captcha
-- Purpose:   Removes the unused CAPTCHA (Cloudflare Turnstile) integration.
--            The Edge Function, client components, and CSS were already deleted
--            from the codebase. This migration drops the now-orphaned table.
--
-- Safe to run twice:  YES. DROP TABLE IF EXISTS is idempotent.
-- Affects live DB:    NO — owner must run this after backing up.
--                      (This is a code PR; the SQL is provided for the owner
--                       to apply manually.)
--
-- Before running, verify the table exists:
--   SELECT to_regclass('public.captcha_verifications');
--   -- Expected: captcha_verifications (non-null) if not yet dropped
--
-- After running, verify it is gone:
--   SELECT to_regclass('public.captcha_verifications');
--   -- Expected: NULL
--
-- How to undo:  Recreate the table from the original baseline schema
--               (see git history for the captcha_verifications CREATE TABLE
--               statement). The table had no user data of value — it only
--               stored transient verification tokens.
-- ─────────────────────────────────────────────────────────────────────────────

DROP TABLE IF EXISTS public.captcha_verifications CASCADE;

NOTIFY pgrst, 'reload schema';

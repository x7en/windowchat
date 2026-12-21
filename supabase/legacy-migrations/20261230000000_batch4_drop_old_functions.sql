-- Batch 4: O-1 — Drop old join_room / reclaim_admin signatures.
--
-- The baseline created 2-argument versions that skip the Key A / Key B
-- TOTP checks. Later migrations added 3-argument versions (with
-- p_totp_code DEFAULT NULL) but never dropped the old ones. With both
-- overloads present, a 2-argument call reaches the old version by exact
-- match, bypassing TOTP.
--
-- We drop the exact old signatures only. The 3-arg versions (which
-- return text and enforce TOTP) are untouched.

BEGIN;

-- Old 2-arg join_room (returns boolean, no TOTP check)
DROP FUNCTION IF EXISTS public.join_room(text, text);

-- Old 2-arg reclaim_admin (returns boolean, no TOTP check)
DROP FUNCTION IF EXISTS public.reclaim_admin(text, text);

NOTIFY pgrst, 'reload schema';

COMMIT;

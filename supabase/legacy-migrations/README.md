# Legacy Migrations

These migration files are preserved for historical reference. They are **not**
run by the Supabase CLI or the test suite.

## Why they're here

The B-4 refactor (migration squash) consolidated all 25 migrations
(2026-12-12 → 2027-01-05) into a single baseline file:

```
supabase/migrations/20270106000000_baseline_schema.sql
```

The baseline reproduces the exact same schema (12 tables, 54 functions) as
the live database. It is the only file new deployments need.

## What changed in the baseline

- The freshness check (`DO $$ ... RAISE EXCEPTION ... $$`) was removed from
  the initial migration so the baseline runs on non-empty test databases.
- The `security_hardening` migration (nested `$$` dollar-quoting, PGlite-
  incompatible) is skipped; its statements are re-issued via the `batch6`
  migration with distinct dollar-quote tags.
- The `rls_auto_enable` event trigger function (which existed on the live DB
  but was never in a migration file) was captured and added.
- **Digit fix:** `batch7_polaris_hardening` accidentally reverted the TOTP
  digit counts that `digit_swap` had set. The baseline corrects this:
  `verify_identity_totp` → 5 digits (Key A), `verify_totp_code` → 8 digits
  (Key B), matching the app code and user spec. The live DB still has the
  buggy 8/6 versions and needs a separate corrective migration.

## Earlier insecure migrations

The files dated `20260728`–`20260809` are from an earlier, insecure version:
plaintext passwords, no RLS, public storage. They are kept only for audit.

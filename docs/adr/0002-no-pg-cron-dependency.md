# ADR 0002: Do not depend on pg_cron for scheduled cleanup

## Status
Accepted

## Context

The auto-delete inactive users feature (PR #59) needs to run periodically
to clean up accounts inactive for 90+ days. PostgreSQL's `pg_cron`
extension is the natural choice for server-side scheduled SQL, but it is
not available on all Supabase plans and is not installed on this project's
live Supabase instance.

## Decision

Implement the cleanup as a SECURITY DEFINER function
(`cleanup_inactive_users()`) that can be called manually by a site admin
through the POLARIS dashboard. The migration includes a `pg_cron` schedule
in a `DO $$ ... IF EXISTS (SELECT ... pg_extension ... cron.schedule ...)` 
block that is a no-op when `pg_cron` is not installed.

## Consequences

- **Cleanup must be triggered manually** from the POLARIS dashboard until
  `pg_cron` is installed or an external scheduler (Vercel Cron, GitHub
  Actions scheduled workflow) is configured.
- **The function is idempotent** — running it multiple times is safe.
- **The `DO $$` block uses distinct dollar-quote tags** (`$cron$`, `$job$`)
  to avoid the nested `$$` parsing issue that affects PGlite tests.

## Alternatives Considered

- **Require pg_cron**: Rejected — it's not installed on the live instance,
  and requiring it would block the feature.
- **Vercel Cron**: Considered as a future enhancement, but requires a
  serverless function endpoint and an auth mechanism for the cron call.
- **External script (GitHub Actions scheduled)**: Feasible but adds CI
  complexity for a low-frequency cleanup task.

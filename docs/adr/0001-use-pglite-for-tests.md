# ADR 0001: Use PGlite for database tests

## Status

Accepted

## Context

The project has 16 PostgreSQL migrations with complex schema (RLS policies,
SECURITY DEFINER functions, triggers, cron scheduling). Testing these against
a real Postgres instance requires either:

1. A Docker Compose Postgres container — adds Docker as a test dependency,
   slows test startup, and isn't available in all CI environments.
2. A hosted Supabase test project — adds network latency, costs money, and
   risks polluting a shared instance.
3. An in-process Postgres — no external dependencies, fast startup, but
   limited compatibility with Postgres extensions.

## Decision

Use [@electric-sql/pglite](https://github.com/electric-sql/pglite) — a
WASM-compiled Postgres that runs in Node.js without a separate server
process.

## Consequences

- **Tests start in ~2 seconds** instead of 30+ seconds for Docker Postgres.
- **No external dependencies** — tests run anywhere Node runs.
- **The `security_hardening` migration is skipped** because PGlite can't
  parse nested `$$` dollar-quoting in `DO $$ ... cron.schedule($$...$$) $$`.
  This is a known limitation; the migration's CHECK constraints are tested
  manually against the live Supabase instance instead.
- **`auth.admin_delete_user()` is not available** — tests use direct
  `DELETE FROM auth.users` instead.
- **15 of 16 migrations are tested** in chronological order.

## Alternatives Considered

- **Docker Postgres**: Rejected for CI complexity and slow startup.
- **Testcontainers**: Rejected for the same reasons as Docker Postgres.
- **Supabase local CLI**: Rejected because it wraps Docker Postgres with
  extra steps.

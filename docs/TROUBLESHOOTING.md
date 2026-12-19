# Troubleshooting

Common issues and their solutions.

## Build Issues

### `tsc --noEmit` fails with module resolution errors

**Cause:** `node_modules` is stale or incomplete.
**Fix:**

```bash
rm -rf node_modules package-lock.json
npm install
```

### `npm run build` fails with "Cannot find module"

**Cause:** A dependency was removed but still imported.
**Fix:** Check `src/` for imports of removed packages. The dead UI components
were deleted in PR #60; ensure no code imports from `@/components/ui/` or
`@/lib/utils`.

### Vite build warnings about "use client" directives

**Cause:** Third-party packages (`@tanstack/react-query`, `react-router`)
include `"use client"` directives. These are harmless warnings from
rolldown.
**Fix:** No action needed — these are informational.

### ESLint reports prettier/prettier errors

**Fix:** Run `npm run format` to auto-fix all formatting issues.

## Runtime Issues

### Blank page on load

**Cause:** Missing environment variables or Supabase misconfiguration.
**Fix:**

1. Check `.env.local` against `.env.example`.
2. Verify `VITE_SUPABASE_URL` is reachable from the browser.
3. Check browser console for errors.
4. Verify anonymous sign-in is enabled in Supabase Auth settings.

### Messages don't send or receive

**Cause:** Realtime subscription failed or RLS blocking access.
**Fix:**

1. Check the browser Network tab for WebSocket connections to Supabase.
2. Verify the user is a member of the room (`room_members` table).
3. Check Supabase Realtime is enabled for the `messages` table.
4. Verify RLS policies allow the user to read/insert messages.

### Encryption key errors

**Cause:** The encryption key in localStorage doesn't match the room's key.
**Fix:**

1. The chat UI shows a message explaining how to paste the key.
2. Ask the room admin for the current encryption key.
3. If key rotation occurred, all members need the new key.

### Avatar upload fails

**Cause:** File too large, wrong type, or EXIF stripping fails.
**Fix:**

1. Max avatar size is 2 MB.
2. Allowed types: JPEG, PNG, WebP, GIF.
3. SVG is blocked for security.
4. If the file is valid but upload fails, check Supabase Storage bucket
   permissions and size limits.

### "permission denied for table users"

**Cause:** The `cleanup_inactive_users` function can't delete from
`auth.users`.
**Fix:** Ensure the function is called by an authenticated site admin.
The function is `SECURITY DEFINER` and handles the permission escalation
internally. If testing in PGlite, grant permissions:

```sql
GRANT SELECT, INSERT, DELETE ON auth.users TO authenticated, service_role;
```

## Database Issues

### Migration fails with "function already exists"

**Cause:** Migrations are being applied out of order.
**Fix:** Apply migrations in chronological order (by filename timestamp).
Never skip or reorder migrations.

### PGlite test fails with nested `$$` error

**Cause:** The `security_hardening` migration uses nested dollar-quoting
that PGlite can't parse.
**Fix:** This migration is intentionally skipped in tests
(`tests/testDbHelper.mjs`). Its CHECK constraints are tested manually
against the live Supabase instance.

### pg_cron job doesn't run

**Cause:** `pg_cron` extension is not installed on the Supabase instance.
**Fix:** The auto-delete cleanup can be triggered manually from the
POLARIS dashboard. To enable automatic scheduling, install `pg_cron`:

```sql
CREATE EXTENSION IF NOT EXISTS pg_cron;
```

## Deployment Issues

### Vercel build fails

**Cause:** Missing build-time environment variables.
**Fix:** Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in
Vercel project settings (Build & Development Settings → Environment
Variables). These are compiled into the browser bundle at build time.

### Docker container exits immediately

**Cause:** Missing runtime environment variables.
**Fix:** Ensure `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` are passed to the container. Check logs:

```bash
docker logs windowchat
```

### `/healthz` returns 503

**Cause:** The server is shutting down (SIGTERM received).
**Fix:** Wait a few seconds for the new container/process to start, then
retry. If persistent, check for crash loops in the logs.

## Development Issues

### Pre-commit hook fails

**Cause:** Lint or typecheck errors.
**Fix:** Run `npm run lint --fix` and `npm run typecheck` to find and fix
the errors. The pre-commit hook runs lint + typecheck (not tests — tests
take ~2 min and run in CI).

### Commit rejected by commitlint

**Cause:** Commit message doesn't follow conventional commits format.
**Fix:** Use the format `type(scope): subject`. Examples:

```
feat(chat): add message grouping
fix(crypto): handle missing key on decrypt
docs(security): update threat model
```

### Tests timeout (2+ minutes)

**Cause:** PGlite setup is slow on first run.
**Fix:** This is expected — PGlite compiles the WASM Postgres on first
use. Subsequent runs are faster. The test suite has 196 tests that create
in-memory databases for each test file.

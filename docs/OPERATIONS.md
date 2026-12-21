# Operations

Last updated: 2026-12-31. This document consolidates the go-live guide,
release checklist, and self-hosting plan into one current reference.

## Go-live checklist

### Owner tasks (only you can do these)

1. **Set the service-role key.** Vercel → project → Settings → Environment
   Variables → add `SUPABASE_SERVICE_ROLE_KEY` (Production only). Needed by
   the destructive buttons (clear messages, delete room, site-admin room
   removal, inactive-user cleanup).

2. **Set `APP_ORIGIN`.** The canonical origin for sitemap URLs. Set in
   Vercel environment variables (e.g. `https://your-app.vercel.app`).

3. **Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.** Server-side
   copies of the public Supabase URL and anon key.

4. **Verify env vars are not prefixed with `VITE_`** unless they are
   safe for the browser bundle. Only `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_PUBLISHABLE_KEY` should have the `VITE_` prefix.

### Verified working

- Two users in one room, text both directions, live
- Read receipts
- Photo upload + display (encrypted)
- Voice recording (encrypted, plays back)
- Camera snapshot
- Encryption: key per room, held only by the browser
- RLS enforced on all tables
- CSP with per-request nonce

## Release process

1. All tests pass: `npm run check` (typecheck + lint + test + build)
2. No secrets in the diff
3. Squash and merge the PR on GitHub
4. Vercel auto-deploys from `main`
5. After deploy: open the app, log in, send a test message

## Backups

- **Supabase:** the Free tier does not include automated backups. Take
  manual snapshots from the Supabase dashboard (Database → Backups)
  before any migration that changes the schema.
- **Storage:** media files are in the `chat-media` bucket. They are
  not backed up automatically. If a room is deleted, its media is
  deleted first (see `deleteRooms` in `admin.server.ts`).
- **Room keys:** stored in browser localStorage/IndexedDB only. A
  database backup cannot restore a lost room key. Keep keys somewhere
  safe before changing devices or domains.

## Recovery

### If you lose your authenticator (H-4)

1. Use a **recovery code** (if generated and confirmed). Codes work
   immediately — enter one in the login modal.
2. Use the **recovery phrase** (if set). This has a 24-hour delay. An
   alert is recorded in `polaris_recovery_alerts`; the owner can cancel
   from a logged-in session.

### If the service-role key is compromised

Rotate it in the Supabase dashboard (Project Settings → API Keys →
Rotate). Update the `SUPABASE_SERVICE_ROLE_KEY` environment variable
in Vercel. The old key stops working immediately.

### If a room key is lost

The room admin can rotate the encryption key (Settings → Rotate
encryption key). All members must receive the new key. Old messages
remain readable if members still have the old key.

## Self-hosting

WindowChat runs on:
- **Vercel** (or any Node.js host) for the app server
- **Supabase** for database, auth, storage, and realtime

To self-host on a different provider:

1. Set up a Supabase project (or self-host Supabase).
2. Run all migrations in `supabase/migrations/` in chronological order.
3. Set the environment variables (see `.env.example`).
4. Build and deploy: `npm ci && npm run build`.
5. Configure the Supabase project:
   - Enable anonymous sign-ins (Auth → Settings)
   - Create the `chat-media` storage bucket (private, 12 MiB limit)
   - Enable Realtime on the `messages` table
   - Enable Realtime Authorization (for private channels, M-6)

## Monitoring

The POLARIS dashboard (accessible from the site-admin room) shows:
- Database size, connections, cache hit rate, uptime
- Storage usage by room, avatar storage, unattributed files
- Object count
- Inactive user count and cleanup controls
- TOTP status and recovery code management
- Admin session status and step-up auth

For Supabase-level monitoring (CPU, RAM, plan quotas), use the
Supabase dashboard — those metrics are not exposed through the SQL API.

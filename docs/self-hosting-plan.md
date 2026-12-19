# Fresh standalone WindowChat installation

**Decision: start clean.** The owner chose a fresh installation rather than a data
transfer: the previous site's data is not needed, and no one asked for its history.
This repository now ships **one** migration that builds an empty WindowChat database
from scratch, and the app is configured for an independently owned Supabase project
and a Node host the owner controls.

Nothing here imports users, rooms, messages or files from the old site, and nothing
here touches that site. The old Lovable project can stay exactly as it is.

- [Architecture and encryption guide](WindowChat_Guide.md) — how the browser, server and Supabase fit together.
- [Migration directory](../supabase/migrations) — the single active baseline.
- [Legacy migrations](../supabase/legacy-migrations) — the original 13 files, kept only as history.

## What you get

| Area       | Fresh installation                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web app    | TanStack Start, built with plain Vite + Nitro to a Node server (`node .output/server/index.mjs`). No provider preset.                                    |
| Backend    | An empty, dedicated Supabase project: PostgreSQL 15+, Auth, PostgREST, Realtime and Storage.                                                             |
| Schema     | One transactional migration creating five tables, one view, 12 functions, RLS, explicit grants, four Storage policies and a private `chat-media` bucket. |
| Data       | None. No demo room, no profiles, no memberships, no messages, no admin account and no objects.                                                           |
| Identity   | Anonymous Supabase sign-in. A browser session is created on first visit; there is no seeded user or password.                                            |
| Site admin | Optional, provisioned deliberately by the database owner. Never seeded.                                                                                  |
| Secrets    | `.env` is no longer tracked. Copy `.env.example` to `.env.local`; only the service-role key is secret.                                                   |

## 1. Prepare the target project

Create a **new, empty** Supabase project — hosted, or a pinned self-hosted stack.
Do not reuse a project that already holds another application's tables, Auth users or
buckets: the baseline refuses to run in that case rather than mixing data.

Requirements:

- PostgreSQL 15 or newer (the `rooms_public` view uses `security_invoker`).
- The standard Supabase schemas and roles initialized: `auth`, `storage`, `extensions`,
  `anon`, `authenticated`, `service_role`, `auth.uid()`, `storage.foldername()`.
- `pgcrypto` available in the `extensions` schema (the baseline creates it).
- Anonymous sign-ins **enabled**. Hosted: Authentication → Sign In / Providers →
  Anonymous sign-ins. Self-hosted: `ENABLE_ANONYMOUS_USERS=true` in the Supabase stack
  (it defaults to `false` in the upstream Docker example). This is a Supabase setting,
  not a Vite one.
- Row-level security still enabled on `storage.objects` (the baseline checks this).
- Enough upload headroom for a 10 MiB attachment plus encryption overhead. The baseline
  sets the bucket limit to 12 MiB; a lower global Storage limit still applies.

`supabase/config.toml` configures the **local CLI** only (project name, anonymous
sign-ins, 12 MiB bucket limit, seeding disabled). It does not configure a hosted project
or supply credentials. If you use the CLI, link it to your own project and push the
migration; otherwise apply [`20261212000000_windowchat.sql`](../supabase/migrations/20261212000000_windowchat.sql)
once, as the database owner, in the SQL editor or with `psql`.

## 2. Apply the baseline, then verify it before anyone signs in

```bash
# Hosted or self-hosted, applied once to an empty project:
supabase db push          # or paste the migration into the SQL editor
```

The migration runs in a single transaction and aborts if it finds any of the five
application tables, any `auth.users` row, any storage bucket or any storage object.
That guard is intentional: it is a fresh-install script, not an upgrade or a reset.

Run these read-only checks immediately afterwards, **before opening the app**. If any
result differs, stop and inspect rather than deleting rows to force a match.

```sql
-- Expect 0 for every count, and exactly one private 12 MiB bucket.
SELECT
  (SELECT count(*) FROM public.rooms)         AS rooms,
  (SELECT count(*) FROM public.room_members)  AS members,
  (SELECT count(*) FROM public.messages)      AS messages,
  (SELECT count(*) FROM public.profiles)      AS profiles,
  (SELECT count(*) FROM public.auth_attempts) AS attempts,
  (SELECT count(*) FROM auth.users)           AS users,
  (SELECT count(*) FROM storage.objects)      AS objects;

SELECT id, public, file_size_limit FROM storage.buckets WHERE id = 'chat-media';

-- Expect 5 rows here (all five application tables), and messages in the publication.
SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1;
SELECT tablename FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND schemaname = 'public';

-- Expect 12 functions in public and 5 RLS-enabled tables.
SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prokind = 'f';

-- Expect the four windowchat_* policies; any unrelated Storage policy is untouched.
SELECT policyname FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects' ORDER BY 1;
```

The same checks are automated in [`tests/windowchat-baseline.test.mjs`](../tests/windowchat-baseline.test.mjs),
which builds the schema in an in-process PostgreSQL (PGlite) with stand-ins for the
Supabase roles, Auth and Storage, then exercises rooms, joining, profiles, messages,
avatars, read receipts, reclaiming admin and site-admin flows. It is a schema test, not
a live Supabase or browser test. See [What was verified](#what-was-verified).

### Optional: a site administrator

There is no default site admin, no "first user wins" rule and no seeded password. A
site admin is any member of a room whose `is_site_admin` flag is set, so provision one
only if you actually want a dashboard that can list and delete other rooms:

1. In the app, create a **private, password-protected** room for operations and join it
   with the account that should administer the site.
2. As the database owner, flag that room:

   ```sql
   UPDATE public.rooms SET is_site_admin = true WHERE id = 'your-private-room';
   ```

3. Sign in with that account and open the room. The app shows the site-admin dashboard
   instead of the chat.

The flag requires the room to have a password (a table check enforces it) and the room
is excluded from the dashboard's own list, so it cannot delete itself. Treat the
membership list as the access list: changing the room password does **not** remove
existing members. To revoke access, delete the membership row:

```sql
DELETE FROM public.room_members WHERE room_id = 'your-private-room' AND user_id = '<uuid>';
```

## 3. Configure and build the app

```bash
npm install
cp .env.example .env.local
```

| Scope                         | Variables                                            | Notes                                                                                                  |
| ----------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Browser, baked into the build | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Must be the browser-reachable HTTPS API URL. Rebuild after changing them.                              |
| Server runtime                | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`           | Same project. Required by the auth middleware.                                                         |
| Server secret only            | `SUPABASE_SERVICE_ROLE_KEY`                          | Privileged cleanup. Runtime secret store only — never `VITE_*`, Git or an image layer.                 |
| Optional                      | `APP_ORIGIN`                                         | Absolute origin for `/sitemap.xml`, e.g. `https://chat.example.com`. Falls back to the request `Host`. |

Then:

```bash
npm run typecheck
npm run build            # writes .output/ (Node server + assets)
node .output/server/index.mjs
```

Deploy the **whole `.output` directory** and run it as a Node server. Uploading only
the browser assets is not enough: room deletion, message clearing and the site-admin
actions are TanStack server functions that need the server runtime and the service-role
key. A static host cannot run them.

[`vercel.json`](../vercel.json) pins the build to Bun with the committed lockfile and
places functions in Mumbai (`bom1`), next to the database. The Vite config picks the
Nitro preset from the environment: `vercel` when `VERCEL=1`
(which Vercel sets during its own builds), `node-server` everywhere else. Set
`NITRO_PRESET` to override either. On Vercel, the build needs `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` at **build** time (they are compiled into the browser
bundle) and `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and
`APP_ORIGIN` at runtime. Keep the service-role key out of `VITE_*`; it is server-only.

Put the app behind an HTTPS reverse proxy (Caddy, nginx) on a domain you own, and keep
the Supabase API reachable over HTTPS and WebSockets from the browser. Databases and
admin interfaces should not be publicly reachable.

## 4. Test with two real browsers

The schema tests and a build prove the code compiles and the SQL behaves. They do not
prove a live stack. Before inviting anyone:

- [ ] Open the site in a private window: a profile screen appears, not a seeded login.
- [ ] Create a room with a password and recovery phrase; note the invite it shows.
- [ ] Join from a second browser/profile; send text both ways and watch Realtime deliver it.
- [ ] Send an image, a file, a camera snapshot and a voice clip; confirm each downloads and decrypts.
- [ ] Reload both browsers: the room reopens only while the session is a member.
- [ ] Open a room in a browser without its key: text and attachment sending are blocked,
      the draft is kept, and the message explains how to paste the key.
- [ ] Check read receipts, presence, typing, rename and avatar update.
- [ ] As the room admin, clear messages and delete a disposable room; confirm both rows
      and objects are gone.
- [ ] If you provisioned site admin, verify the dashboard lists and deletes only other rooms.
- [ ] Confirm `/sitemap.xml` returns your origin, and that no request goes to a third-party host.

## 5. Operate it

- **Backups.** Schedule encrypted PostgreSQL dumps and Storage copies, keep them off the
  server, and restore one into an empty environment before you rely on it.
- **Keys.** Encryption keys live only in members' browser `localStorage` under
  `encKey:<roomId>`. Neither a database backup nor the recovery phrase can restore them.
  Losing a key loses that room's encrypted text and attachments for that device.
- **Anonymous identity.** Clearing site data or signing out of the browser creates a new
  anonymous identity; the display name is not an identity. The app drops a remembered
  room when the current session is no longer a member, so a returning visitor rejoins.
- **Upgrades.** Deploy a new image, keep the previous one for rollback, and apply schema
  changes as new migrations — never re-run the baseline. Object cleanup during admin
  deletion lists one folder level and is not atomic with row deletion; verify both after
  a failed deletion.
- **Retire the old site.** This plan does not require it. If you later stop the previous
  Lovable project, do that deliberately from the owner's account; it is unrelated to
  running this installation.

## What was verified

Verified in this repository on Node 22.22.3, offline, with no live Supabase project:

| Check                                            | Result                                                                                                                  |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `node --test tests/windowchat-baseline.test.mjs` | 3/3 pass: empty install, guard on a non-empty target, and room/profile/message/media/admin flows under simulated roles. |
| `npm run typecheck`                              | Passes.                                                                                                                 |
| `npm run build`                                  | Produces `.output` with the Nitro `node-server` entry.                                                                  |
| Server-rendering smoke test                      | Built handler returns HTTP 200 for `/` with placeholder settings and makes no external fetches.                         |
| Clean install                                    | Lockfile regenerated from the public npm registry; no provider package-cache URLs.                                      |

**Not verified:** an actual Supabase project (hosted or self-hosted), anonymous sign-in,
Realtime delivery, Storage uploads, transactional e-mail, browser rendering, or any
device/browser behaviour. Those need the checklist above on a real deployment.

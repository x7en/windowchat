# Deployment Guide

This guide covers the release process, rollback procedure, staging
environment, and deployment platforms.

## Prerequisites

- Node.js 22.12+ (see `.nvmrc`)
- npm 10+ (see `engines` in `package.json`)
- A Supabase project with all migrations applied
- Environment variables configured (see `.env.example`)

## Environment Variables

### Build-time (compiled into browser bundle)

- `VITE_SUPABASE_URL` — Supabase API URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase publishable (anon) key

### Runtime (server-side only)

- `SUPABASE_URL` — Same as `VITE_SUPABASE_URL` (server-side)
- `SUPABASE_PUBLISHABLE_KEY` — Same publishable key (server-side)
- `SUPABASE_SERVICE_ROLE_KEY` — Service role key (never in `VITE_*`)
- `APP_ORIGIN` — Optional, for sitemap URLs
- `SENTRY_DSN` — Optional, for error tracking
- `NITRO_PRESET` — Optional, `vercel` or `node-server`

## Release Process

### 1. Pre-release checks

```bash
npm run lint
npm run typecheck
npm run build
npm test          # 196 tests must pass
npm audit --omit=dev --audit-level=high
```

### 2. Version bump

Update `version` in `package.json` following semver:

- **Patch** (1.1.0 → 1.1.1): bug fixes
- **Minor** (1.1.0 → 1.2.0): new features, backward-compatible
- **Major** (1.1.0 → 2.0.0): breaking changes

Update `CHANGELOG.md` with the new version section.

### 3. Deploy

#### Vercel

The project is configured for Vercel in `vercel.json`:

- `installCommand: npm install`
- `buildCommand: npm run build`
- `regions: ["bom1"]` (Mumbai, near the Supabase instance)

Push to `main` → Vercel auto-deploys.

#### Self-hosted (VPS/Docker)

```bash
# Build the Docker image
docker build -t windowchat:latest \
  --build-arg VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
  --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY \
  .

# Run with runtime env vars
docker run -d --name windowchat \
  -p 3000:3000 \
  -e SUPABASE_URL=$SUPABASE_URL \
  -e SUPABASE_PUBLISHABLE_KEY=$SUPABASE_PUBLISHABLE_KEY \
  -e SUPABASE_SERVICE_ROLE_KEY=$SUPABASE_SERVICE_ROLE_KEY \
  --env-file .env.local \
  --restart unless-stopped \
  windowchat:latest
```

#### Self-hosted (bare Node)

```bash
npm ci
npm run build
node .output/server/index.mjs
```

Use a process manager (PM2, systemd) to keep the server alive:

```bash
pm2 start .output/server/index.mjs --name windowchat
pm2 save
pm2 startup
```

### 4. Post-deploy verification

- `curl https://your-domain/healthz` → `{"status":"ok",...}`
- Open the site in a browser → login modal appears
- Create a test room → messages send and receive
- Check `/sitemap.xml` → returns XML with your origin

### 5. Apply database migrations

Migrations are forward-only. Apply them in chronological order:

```bash
supabase db push
# or
psql $DATABASE_URL -f supabase/migrations/YYYYMMDD_description.sql
```

**Never re-run a migration that has already been applied.**

## Rollback Procedure

### Application rollback

1. **Vercel**: Use the Vercel dashboard "Instant Rollback" button, or:
   ```bash
   vercel --prod --prebuilt  # redeploy previous build
   ```
2. **Docker**:
   ```bash
   docker stop windowchat
   docker run -d --name windowchat ... windowchat:previous-tag
   ```
3. **PM2**:
   ```bash
   pm2 start .output-previous/server/index.mjs --name windowchat
   ```

### Database rollback

**There are no DOWN migrations.** Database changes are irreversible.
If a migration causes issues:

1. Do NOT attempt to reverse it by editing the migration file.
2. Write a **new** migration that fixes the problem (e.g., if a column
   was added incorrectly, add a migration to alter/drop it).
3. Apply the fix migration.

### Emergency: purge bad data

Use the POLARIS dashboard or `admin.server.ts` functions:

- `purgeOrphanData()` — removes orphaned storage objects
- `purgeEverything()` — **nuclear option**, deletes all data

## Staging Environment

Currently, all deployments go to production. To set up staging:

1. Create a second Vercel project pointing at the same repo.
2. Set the branch to a `staging` branch.
3. Configure a separate Supabase project for staging.
4. Use different `VITE_SUPABASE_URL` and keys.

**Blue-green deployment** is not currently configured. For zero-downtime
deploys on Vercel, Vercel handles this automatically (new deployment is
built and switched atomically). For self-hosted, use a reverse proxy
(nginx/Caddy) with two upstreams and switch between them.

## Health Check

The server exposes `/healthz`:

```
GET /healthz
→ 200 {"status":"ok","uptime_ms":12345,"entry_loaded":true,"timestamp":"..."}
```

Use this for:

- Docker `HEALTHCHECK`
- Load balancer health probes
- Uptime monitoring (e.g., UptimeRobot, Pingdom)

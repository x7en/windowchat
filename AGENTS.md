# Contributing to WindowChat

WindowChat is now installed fresh, not migrated from another backend. Keep that
property in mind when changing anything below.

## Ground rules

- Do not rewrite published git history. Add commits; do not force-push, rebase,
  amend or squash commits that are already pushed.
- Keep the branch in a working state. Run `npm run typecheck`, `npm run test` and
  `npm run build` before you push.
- Never commit real environment files or secrets. `.env` is not tracked; use
  `.env.local` locally and the host's secret store in production. Only
  `SUPABASE_SERVICE_ROLE_KEY` is secret.

## Database changes

- [`supabase/migrations/20270106000000_baseline_schema.sql`](supabase/migrations/20270106000000_baseline_schema.sql)
  is the one baseline for a new, empty project. Do not edit it once a project has been
  created from it; add a new, dated migration in `supabase/migrations/` instead.
- [`supabase/legacy-migrations/`](supabase/legacy-migrations) is history from the previous
  installation. Never replay or renumber it. Some files have wrong TOTP digit counts
  or other issues — they are kept for reference only.
- Update [`src/integrations/supabase/types.ts`](src/integrations/supabase/types.ts) with any
  schema change, and extend [`tests/windowchat-baseline.test.mjs`](tests/windowchat-baseline.test.mjs)
  if the change affects tables, grants, policies, functions or Storage rules.

## Configuration

- Do not reintroduce a provider-specific Vite preset, a package-cache registry or a
  hosted editor integration. [`vite.config.ts`](vite.config.ts) should stay a plain
  Vite + TanStack Start + Nitro `node-server` build.
- New environment variables belong in [`.env.example`](.env.example) with a safe
  placeholder, and in the table in the README.

## Routes

TanStack Start uses **file-based routing**. Every `.tsx` file in `src/routes/`
defines a route. Do **not** create `src/pages/`, `src/routes/_app/index.tsx`, or
`app/layout.tsx` — those are Next.js / Remix conventions. The only root layout
is `src/routes/__root.tsx`. `routeTree.gen.ts` is auto-generated; don't edit it.

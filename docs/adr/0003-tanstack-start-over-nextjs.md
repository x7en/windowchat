# ADR 0003: Use TanStack Start instead of Next.js

## Status

Accepted

## Context

WindowChat was originally built on Lovable (a low-code platform) and needed
to be migrated to a proper framework. The options were:

1. **Next.js** — the most popular React framework, with SSR, server actions,
   and a mature ecosystem.
2. **TanStack Start** — a newer full-stack React framework built on TanStack
   Router + Vite + Nitro, with server functions and type-safe routing.
3. **Remix** — a full-stack framework focused on web standards, now merged
   into React Router v7.

## Decision

Use **TanStack Start** for the migration.

## Consequences

- **Type-safe routing** — route params, search params, and loaders are
  fully typed end-to-end.
- **Server functions** — `createServerFn` provides a clean RPC-style API
  for server-side logic (room admin, cleanup, metrics) without separate API
  route files.
- **Vite-native** — the build pipeline is pure Vite + Nitro, which means
  fast HMR and a simple config.
- **Smaller ecosystem** — fewer plugins and integrations than Next.js.
  Vercel deployment works but requires manual configuration via
  `vercel.json` and the Nitro Vercel preset.
- **Beta-stage framework** — `@tanstack/react-start` and `nitro` are on
  beta release channels, which carries some risk of breaking changes.

## Alternatives Considered

- **Next.js**: Rejected because the project's routing needs are simple and
  Next.js's App Router conventions (route handlers, server components,
  metadata API) would add complexity without proportional benefit. The
  project already uses `@tanstack/react-query` and `@tanstack/react-router`
  in the client, so TanStack Start was a natural fit.
- **Remix/React Router v7**: Considered but TanStack Router's type-safety
  and devtools were preferred.

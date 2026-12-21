# Architecture Decision Records (ADRs)

ADR records capture the "why" behind technical decisions — not just what was
done, but the alternatives considered and the rationale for the choice.

## Index

| ADR                                                  | Title                                                 | Status               |
| ---------------------------------------------------- | ----------------------------------------------------- | -------------------- |
| [0001](0001-use-pglite-for-tests.md)                 | Use PGlite for database tests                         | Accepted             |
| [0002](0002-no-pg-cron-dependency.md)                | Do not depend on pg_cron for scheduled cleanup        | Accepted             |
| [0003](0003-tanstack-start-over-nextjs.md)           | Use TanStack Start instead of Next.js                 | Accepted             |
| [0004](0004-custom-css-over-tailwind-for-chat-ui.md) | Custom CSS for chat UI, Tailwind only for error pages | Accepted             |
| [0005](0005-npm-over-bun.md)                         | Use npm instead of Bun                                | Accepted             |
| [0006](0006-dual-totp-polaris.md)                    | POLARIS dual-TOTP with independent keys               | Accepted             |
| [0007](0007-extractable-keys-in-localstorage.md)     | ECDH keys in localStorage as extractable base64       | Accepted (with risk) |
| [0008](0008-vite-8-oxc-over-esbuild.md)              | Use oxc minifier in Vite 8 instead of esbuild drop    | Accepted             |

## Format

Each ADR follows this structure:

```
# ADR NNNN: Title

## Status
Accepted | Superseded by ADR-NNNN | Deprecated

## Context
What is the problem being addressed? What constraints exist?

## Decision
What was decided?

## Consequences
What are the implications? What becomes easier or harder?

## Alternatives Considered
What other options were on the table? Why were they rejected?
```

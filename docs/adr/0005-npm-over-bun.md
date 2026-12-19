# ADR 0005: Use npm instead of Bun

## Status

Accepted

## Context

The repository had both `bun.lock` (committed) and `package-lock.json`
(gitignored). This created ambiguity about which package manager to use and
which lockfile was authoritative. Vercel's build config also referenced Bun.

## Decision

Standardize on **npm** as the sole package manager:

- Remove `bun.lock`
- Un-gitignore `package-lock.json` and commit it
- Update all documentation to reference `npm` commands
- Update `vercel.json` to use `npm install` and `npm run build`
- Add `engines.npm: ">=10.0.0"` to `package.json`
- Add `.nvmrc` pinning Node 22.12.0

## Consequences

- **One lockfile** — `package-lock.json` is the single source of truth for
  dependency resolution.
- **CI uses `npm ci`** — reproducible installs from the lockfile.
- **Contributors use npm** — no need to install Bun.
- **Slightly slower installs** than Bun, but the tradeoff for universality
  is worth it.

## Alternatives Considered

- **Use Bun exclusively**: Rejected — Bun's lockfile format is not
  compatible with npm, and many contributors and CI environments have npm
  pre-installed but not Bun.
- **Use pnpm**: Considered but rejected to avoid a third lockfile and
  because the project is small enough that npm's performance is adequate.

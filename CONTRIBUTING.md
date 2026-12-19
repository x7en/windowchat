# Contributing to WindowChat

Thank you for your interest in contributing! This guide covers the workflow,
code style, and expectations for contributions.

## Quick Start

```bash
git clone https://github.com/x7en/windowchat.git
cd windowchat
npm install          # uses .nvmrc for Node version
npm run dev          # start dev server at http://localhost:5173
```

See [`.nvmrc`](.nvmrc) for the required Node version (22.12+).

## Development Workflow

### Branching Strategy

- **`main`** — the production branch. All deployments come from `main`.
  Never commit directly to `main`.
- **Feature branches** — named `feat/<short-description>`,
  `fix/<short-description>`, `docs/<short-description>`, etc.
- **Arena branches** — named `arena/<id>-windowchat`. These are managed by
  Arena.ai's Agent Mode and follow the same merge process.

### Pull Requests

1. Create a branch from `main`.
2. Make your changes. Keep PRs focused — one feature or fix per PR.
3. Run the checks locally:
   ```bash
   npm run lint
   npm run typecheck
   npm run build
   npm test
   ```
4. Commit using [conventional commits](https://www.conventionalcommits.org/):
   ```
   feat(chat): add message grouping by sender
   fix(crypto): handle missing key on decrypt
   docs(security): update threat model
   ```
   Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`,
   `build`, `ci`, `perf`, `revert`, `security`
5. Push your branch and open a PR against `main`.
6. CI must pass (lint, typecheck, build, test, audit) before merge.
7. Squash-merge is the default — the commit message becomes the PR title.

### Pre-commit Hooks

[Husky](https://typicode.github.io/husky/) runs `lint` and `typecheck` on
every commit. Commit messages are validated by
[commitlint](https://commitlint.js.org/) against the conventional commits
format.

### CI Pipeline

GitHub Actions runs on every PR:

- **Lint** — ESLint + Prettier
- **Typecheck** — `tsc --noEmit`
- **Build** — `vite build`
- **Test** — PGlite schema + lib tests (196 tests)
- **Audit** — `npm audit --omit=dev --audit-level=high`
- **CodeQL** — static security analysis (weekly + on PR)

## Code Style

- **TypeScript** — strict mode is on. Avoid `any` except where unavoidable.
- **ESLint** — enforces React Hooks rules and TypeScript best practices.
- **Prettier** — formats code on save. Run `npm run format` to auto-fix.
- **No `console.log` in production code.** Use the structured logger
  (`src/lib/logger.ts`) for server-side logging. `console.*` calls are
  stripped from production builds.
- **CSS** — the app uses custom CSS (`src/styles.css`) with a Windows 98
  aesthetic. Tailwind is only used for error/404 pages. Inline styles should
  be minimized in favor of CSS classes.
- **Database** — all schema changes go in new migration files under
  `supabase/migrations/`. Never edit an existing migration. Follow the
  naming convention: `YYYYMMDDHHMMSS_description.sql`.

## Testing

- Tests use Node's built-in test runner with PGlite (in-memory Postgres).
- Run all tests: `npm test`
- Test files are in `tests/*.test.mjs`.
- The test helper (`tests/testDbHelper.mjs`) applies migrations in
  chronological order. If you add a migration, ensure it's compatible with
  PGlite (no nested `$$` dollar-quoting).

## Adding Dependencies

Before adding a new dependency:

1. Check if the functionality can be achieved with the existing dependencies
   or a small utility function.
2. Verify the package has a permissive license (MIT, Apache-2.0, ISC, BSD).
3. Check the package's maintenance status and security advisories.
4. Add it to the appropriate section (`dependencies` or `devDependencies`)
   in `package.json`.
5. Run `npm install` to update `package-lock.json`.
6. Commit both `package.json` and `package-lock.json`.

See [Dependency Policy](docs/DEPENDENCY-POLICY.md) for full guidelines.

## Release Process

See [Deployment Guide](docs/DEPLOYMENT.md) for the release process and
rollback procedures.

## Questions?

- Check [Troubleshooting](docs/TROUBLESHOOTING.md)
- Check [FAQ](docs/FAQ.md)
- Open a GitHub Discussion or Issue

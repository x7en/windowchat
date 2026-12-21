# Dependency Policy

Guidelines for adding, updating, and managing npm dependencies.

## Current State

- **29 declared dependencies** (11 production + 18 dev)
- **197 installed packages** (including transitive)
- **0 known vulnerabilities** (as of last `npm audit`)
- Lockfile: `package-lock.json` (committed, not gitignored)
- Package manager: **npm** (not Bun, not pnpm)

## Adding a New Dependency

Before adding a package, ask:

1. **Is it necessary?** Can the functionality be achieved with existing
   dependencies, the standard library, or a small utility function? A
   50-line function is better than a 500-package dependency tree.

2. **Is the license permissive?** Only these licenses are allowed:
   - MIT
   - Apache-2.0
   - ISC
   - BSD-2-Clause / BSD-3-Clause
   - 0BSD

   **Not allowed**: GPL, AGPL, LGPL, Unlicensed, CC-BY (for code), or any
   "source available" license with usage restrictions.

3. **Is it maintained?** Check:
   - Last publish date (within 12 months)
   - Open issues vs. closed (healthy ratio)
   - Weekly downloads
   - GitHub stars/forks

4. **Is it secure?** Check:
   - No known advisories (`npm audit`)
   - No excessive permissions
   - Reasonable bundle size

5. **Is the version pinned correctly?** Use caret ranges (`^`) for
   semver-compatible updates. Pin exact versions only for:
   - Alpha/beta releases (e.g., `nitro: 3.0.260603-beta`)
   - Packages with a history of breaking patch releases

## Adding Procedure

```bash
# For production dependencies
npm install <package>

# For dev dependencies
npm install --save-dev <package>

# Verify
npm run lint && npm run typecheck && npm run build && npm test
npm audit --omit=dev --audit-level=high

# Commit both files
git add package.json package-lock.json
```

## Updating Dependencies

### Automated (Dependabot)

Dependabot opens PRs weekly for:

- npm production dependencies (minor + patch grouped)
- npm dev dependencies (monthly, all grouped)
- GitHub Actions versions

Major version updates get individual PRs for review.

### Manual

```bash
# Check for outdated packages
npm outdated

# Update a specific package
npm update <package>

# Update all within semver range
npm update

# Major version update (breaking changes possible)
npm install <package>@latest
```

After any update:

1. Run `npm run lint && npm run typecheck && npm run build && npm test`
2. Run `npm audit`
3. Test the specific feature that uses the updated package

## Removing Dependencies

Before removing a package:

1. **Verify it's truly unused:**

   ```bash
   grep -rn "from ['\"]<package>" src/ --include="*.ts" --include="*.tsx"
   grep -rn "require(['\"]<package>" src/ --include="*.ts" --include="*.tsx"
   ```

2. **Check if it's a transitive dependency** that another package needs:

   ```bash
   npm ls <package>
   ```

3. **Remove it:**

   ```bash
   npm uninstall <package>
   ```

4. **Verify nothing broke:**
   ```bash
   npm run lint && npm run typecheck && npm run build && npm test
   ```

## Prohibited Dependencies

- **jQuery** — the app uses React
- **lodash** — use ES2020+ built-in methods
- **moment** — use native `Date` or `Intl`
- **request** — deprecated, use native `fetch`
- **Any package that loads remote code** at runtime
- **Any package with native bindings** (unless required for the platform)

## Security Scanning

- **CI runs `npm audit --omit=dev --audit-level=high`** on every PR
- **Dependabot alerts** are enabled on the GitHub repo
- **CodeQL** runs weekly for static security analysis
- **Manual**: run `npm audit` before any dependency change

## License Compliance

Run this periodically to verify all licenses:

```bash
npx license-checker --summary
```

All production dependencies must be in the allowed license list. If a
transitive dependency has a non-permissive license, it must be documented
and approved.

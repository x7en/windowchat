# Changelog

All notable changes to WindowChat are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] — 2026-12-19

### Added

- Auto-delete inactive users with tag recycling (PR #59)
  - Users inactive for 90+ days are automatically cleaned up
  - Room admin tags are recycled for reuse
  - Site admin can trigger cleanup manually from POLARIS dashboard
  - `prevent_deletion` flag protects specific accounts
- Profile features (PR #58)
  - 10 theme colors, status presets, presence indicators
  - Pixel-style profile avatar loader
- EXIF stripping and attachment security (PR #57)
  - All uploaded images stripped of EXIF/metadata
  - GIF binary metadata parser
  - Magic-byte validation (extension spoofing blocked)
  - SVG uploads blocked
  - Partial upload cleanup on failure
- POLARIS dual-TOTP system (PRs #49–#50)
  - Key A: 5-digit identity TOTP
  - Key B: 8-digit password TOTP
  - Recovery bypasses both TOTP mechanisms (prevents lockout)
  - Keys A and B are completely independent
  - Integrated into existing room architecture
- Emoticon repair (PRs #18–#26)
  - Fixed broken emoticon rendering
  - Added missing emoticons

### Security

- Content Security Policy with per-request nonces and `strict-dynamic`
- HSTS, X-Frame-Options: DENY, X-Content-Type-Options: nosniff
- Permissions-Policy restricting camera/mic/geolocation
- CSRF protection on all server functions
- RLS on every database table
- AES-GCM 256 encryption for room messages
- ECDH P-256 key exchange for multi-device key distribution

### Changed

- Migrated from Lovable to TanStack Start + Vite + Nitro
- Database restructured with 16 migrations
- Build system standardized on npm (removed bun.lock)

### Infrastructure

- CI/CD pipeline with GitHub Actions (lint, typecheck, build, test, audit)
- CodeQL static analysis
- Dependabot for dependency updates
- Husky pre-commit hooks (lint + typecheck)
- Commitlint conventional commit enforcement
- Dockerfile and docker-compose for containerized deployment
- Health check endpoint at `/healthz`
- Graceful shutdown with SIGTERM handling
- Structured JSON logging
- Error tracking integration point (Sentry-ready)
- `.editorconfig` for editor consistency
- `.nvmrc` for Node version pinning

### Removed

- 46 unused shadcn/ui components (~5,500 lines of dead code)
- 36 unused npm dependencies (71 → 29 declared deps)
- 20 unused @radix-ui packages
- `bun.lock` (project uses npm exclusively)
- `tw-animate-css` import from styles.css

## [1.0.0] — 2026-12-12

### Added

- Initial release of WindowChat
- Anonymous chat rooms with optional end-to-end encryption
- Real-time messaging via Supabase Realtime
- File and media sharing (images, video, audio, documents)
- Voice messages with visualizer
- Camera snapshots
- Windows 98 / MSN Messenger aesthetic
- Room admin controls (password, recovery phrase, TOTP)
- Site admin dashboard (POLARIS)
- Sitemap.xml generation
- 16 database migrations
- 196 tests across 15 test files

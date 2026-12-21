# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in WindowChat, please report it
responsibly:

1. **Do NOT open a public GitHub issue.**
2. Email the maintainer directly or use [GitHub's private vulnerability
   reporting](https://github.com/x7en/windowchat/security/advisories/new).
3. Include a clear description of the issue, steps to reproduce, and the
   potential impact.
4. Allow up to 72 hours for an initial response.

## Scope

This policy covers the WindowChat application code in this repository,
including:

- Client-side encryption (`src/lib/roomCrypto.ts`)
- Server functions (`src/lib/*.functions.ts`, `src/lib/admin.server.ts`)
- Authentication and session management
- Supabase database schema and RLS policies (`supabase/migrations/`)
- File upload and EXIF stripping (`src/lib/exifStrip.ts`, `src/lib/chat.ts`)
- TOTP/POLARIS dual-key system (`src/lib/totp.ts`, `src/lib/rooms.ts`)

## Out of Scope

- Vulnerabilities in third-party dependencies (report to the upstream project)
- Issues in Supabase's hosted infrastructure
- Social engineering or phishing attacks
- Attacks requiring physical access to a user's device

## Security Measures Already in Place

- **Content Security Policy** with per-request nonces and `strict-dynamic`
- **HSTS**, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`
- **CSRF protection** on all server functions
- **RLS** (Row-Level Security) on every database table
- **AES-GCM 256** encryption for room messages and attachments
- **ECDH P-256** key exchange for multi-device key distribution
- **EXIF stripping** on all uploaded images
- **Magic-byte validation** on file uploads (extension spoofing blocked)
- **SVG blocked** to prevent stored XSS via uploaded files
- **Permissions-Policy** restricting camera/mic to same-origin

See `docs/SECURITY-TODO.md` for the full triage of known issues and their
current status, and `docs/SECURITY-RISK-LOG.md` for the risk register.

## Disclosure Timeline

- **Report received** → acknowledged within 72 hours
- **Fix developed** → target 7 days for critical, 30 days for high, 90 days
  for medium/low
- **Coordinated disclosure** → published after the fix is deployed, with
  credit to the reporter (unless they prefer to remain anonymous)

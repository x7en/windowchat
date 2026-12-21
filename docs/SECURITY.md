# Security Overview

Last updated: 2026-12-31. This document supersedes the older
`SECURITY-TODO.md` and `SECURITY-RISK-LOG.md` (now deleted). For
historical audit context, see `docs/AUTOPSY-500.md`.

## Architecture

WindowChat is a browser-based chat app built on TanStack Start + Supabase.
All traffic is HTTPS. The server (Nitro) sets CSP, HSTS, X-Frame-Options,
and Permissions-Policy headers on every SSR response.

### Trust boundaries

- **Browser** — the user's device. Holds the room encryption key in
  IndexedDB (non-extractable CryptoKey, ADR 0007).
- **Nitro server** — SSR + server functions. Has the Supabase service
  role key (server-only, never bundled to the browser).
- **Supabase** — Postgres + Auth + Storage + Realtime. RLS is enabled
  on every table.

### Encryption

- Each room has an optional symmetric AES-GCM key shared among members.
- Encryption is **locked at creation**: once `was_ever_encrypted` is
  true, a DB trigger prevents `encryption_enabled` from being set to
  false. The `set_room_encryption` RPC is revoked from authenticated.
- Media files are encrypted client-side before upload.
- Messages are encrypted client-side before insert.

## Security fixes applied

### High severity

| ID  | Fix                                                                                                       | Migration |
| --- | --------------------------------------------------------------------------------------------------------- | --------- |
| H-1 | Auto-delete uses `last_active_at` (not `last_seen_at`), 14-day quarantine, dry-run + confirm, audit table | 20261228  |
| H-2 | Storage DELETE policy restricts to owner or room admin                                                    | 20261227  |
| H-3 | Encryption immutable once enabled (trigger + revoked RPC)                                                 | 20261229  |
| H-5 | `allowedHosts` removed from vite.config.ts                                                                | (code)    |
| H-6 | `bunfig.toml` deleted; `vercel.json` uses `npm ci`                                                        | (code)    |

### Medium severity

| ID   | Fix                                                                                                      | Migration   |
| ---- | -------------------------------------------------------------------------------------------------------- | ----------- |
| M-1  | Column-level grants: `updated_at`, `status_set_at` not client-writable                                   | 20261227    |
| M-2  | Broken pg_cron job dropped; manual cleanup only                                                          | 20261228    |
| M-3  | Column-level INSERT on messages (no `is_announcement`); CHECK on `media_path`/`avatar_path` blocks `://` | 20270102    |
| M-5  | `profiles_set_timestamps` trigger auto-sets timestamps                                                   | 20261227    |
| M-9  | CSP uses exact Supabase host, not `*.supabase.co` wildcard                                               | (code)      |
| M-11 | Invite text stays bundled (no split buttons)                                                             | (no change) |
| M-12 | Secrets redacted from docs (no key rotation)                                                             | (code)      |

### POLARIS hardening

| ID   | Fix                                                                | Migration |
| ---- | ------------------------------------------------------------------ | --------- |
| O-1  | Old 2-arg `join_room`/`reclaim_admin` dropped (bypassed TOTP)      | 20261230  |
| L-8  | `join_room` runs dummy bcrypt for non-existent rooms (timing)      | 20270101  |
| L-11 | `is_site_admin_user` ignores parameter, always checks `auth.uid()` | 20261227  |

### Low severity / cleanup

| ID   | Fix                                                                                              |
| ---- | ------------------------------------------------------------------------------------------------ |
| L-1  | Nested `$$` in migration 18 re-issued with distinct tags for PGlite                              |
| L-3  | Dead destructive helpers removed (`purgeOlderThan`, `purgeEverything`, etc.)                     |
| L-4  | `deleteRooms`/`purgeMediaFor` check results, retry, report failures; storage deleted before rows |
| L-5  | LoginModal encryption label reflects actual room state                                           |
| L-6  | LoginModal suffix examples corrected (5-digit Key A)                                             |
| L-7  | `APP_ORIGIN` added to `.env.example`                                                             |
| L-9  | `hide_presence` sets `last_seen_at` to NULL                                                      |
| L-13 | Raw DB errors mapped to friendly text via `friendlyError()`                                      |

## CSP policy

- `script-src 'self' 'nonce-<per-request>' 'strict-dynamic'` — no `unsafe-inline`.
- `style-src 'self' 'unsafe-inline'` — needed for inline styles in the Win98 UI. Accepted risk.
- `img-src` / `media-src` / `connect-src` use the **exact** Supabase host (M-9).
- `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`.
- HSTS: `max-age=31536000; includeSubDomains`.

## Realtime

- Presence and broadcast channels are marked `private: true` (M-6).
  **Action needed:** enable Realtime Authorization in the Supabase
  dashboard so the `private` flag is enforced. Until then, the channel
  is still public — the flag is a no-op without dashboard-side RLS on
  the `realtime.messages` table.

## Remaining items (deferred)

These require owner decisions or are in later batches:

- **H-4** — POLARIS recovery codes (Part F decision 4: delay, notification, offline codes).
- **O-2** — POLARIS authority after Log Off (server-side session timeout).
- **O-3** — Step-up auth for destructive actions (Part F decision 5).
- **L-2** — Live DB has functions not in any migration (needs `db dump`).
- **L-10** — EXIF stripping for PDF/Office files.

### Batch 9 — COMPLETED (M-4, M-7, M-8, M-10)

- **M-7** — Message sender authentication: ECDSA P-256 signatures on every
  encrypted message. The `sender_signature` column stores a signature over the
  ciphertext, verifiable against the sender's `signing_public_key`.
- **M-8** — Key verification: (a) Private keys stored as non-extractable
  `CryptoKey` objects in IndexedDB (not extractable base64 in localStorage).
  (b) Each user has an ECDSA signing key pair alongside their ECDH key pair.
  (c) Key packages carry a `distribution_signature` (admin signs
  `ephemeral_public_key + recipient_user_id`) so recipients can verify origin
  (item 32). (d) Legacy extractable keys are migrated to non-extractable on
  next load (item 16).
- **M-10** — IP-based rate limiting: `get_client_ip()` extracts the client IP
  from Supabase request headers; `check_ip_rate_limit()` enforces per-IP
  limits on `join_room` (15/10min) and anonymous session creation (5/15min).
  Addresses item 14 (per-UUID limits bypassed by new anonymous sessions).
- **M-4** — CAPTCHA gate: Cloudflare Turnstile integration with server-side
  verification via `verify-captcha` Edge Function. The `captcha_verifications`
  table prevents token replay. Fail-open when `VITE_TURNSTILE_SITE_KEY` is not
  set (development); set the env var to enable in production.
- **Item 33** — Ban bypass: `room_ip_bans` table records banned IPs.
  `kick_room_member` now also bans the user's last known join IP.
  `join_room` checks IP bans alongside user_id bans. `room_members.join_ip`
  records the IP used at join time.

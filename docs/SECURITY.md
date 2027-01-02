# Security Overview

Last updated: 2026-12-12 (PR #85). This document supersedes the older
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

- Presence and broadcast channels do **not** use `private: true`.
  The flag was removed (D5) because no RLS policies exist on
  `realtime.messages`. With the flag set and no policies, enabling
  Realtime Authorization in the Supabase dashboard would block live
  updates. **Do not enable Realtime Authorization** until policies are
  written and tested. Re-add `private: true` at that point.

## Enforcement status

Each protection is one of: **enforced by server**, **on screen only**, or
**not done**. Items marked "on screen only" have UI that promises the
protection, but the server does not enforce it.

| Protection | Status | Notes |
| --- | --- | --- |
| Encryption lock (H-3) | Enforced by server | DB trigger + revoked RPC |
| Storage DELETE (H-2) | Enforced by server | RLS policy |
| Announcement forgery (M-3) | Enforced by server | Column-level INSERT grant |
| One-time code replay (O-8) | Enforced by server | `verify_totp_code` records accepted step |
| IP privacy (F5) | Enforced by server | C1: no `join_ip` column, salted hashes only |
| Room code + Key A (F14) | Enforced by server | E1: room code requires suffix for Key A rooms |
| Password guessing (F15) | Enforced by server | E2: `verify_room_password` member-only, rate-limited |
| Step-up auth (O-3) | On screen only | Server does not enforce. Batch B. |
| Log Off / timeouts (O-2) | On screen only | `end_admin_session` does not revoke access. Batch B. |
| Recovery codes (H-4) | Not done | Codes burn but recover nothing. Batch B. |
| Message signatures (M-7) | Sent but unchecked | Tick marks removed in PR #71. Owner decision. |
| Realtime authorization (M-6) | Not done | `private: true` removed (D5). Needs RLS policies first. |

### Batch 9 — message signing, IP rate limits (partly revised)

- **M-7** — Message sender authentication: ECDSA P-256 signatures are
  **still sent** on every encrypted message. However, the signature
  verification tick marks were removed in PR #71, so **nothing checks
  signatures today**. Signing without checking adds code and risk but
  no protection. The owner's separate decision (A2): keep or remove.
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
  **C1 revision:** IPs are now stored only as salted SHA-256 hashes, not
  plaintext. The `join_ip` column on `room_members` has been dropped. Rate-
  limit rows are deleted after 15 minutes. IP ban hashes expire after 7 days.
  `check_ip_rate_limit` is not callable by browsers (only internally by
  `join_room`). Addresses item 14 (per-UUID limits bypassed by new anonymous
  sessions).
- **M-4** — CAPTCHA: **removed** in PR #81. The owner does not want a
  third-party CAPTCHA. The Edge Function, client components, CSS, and
  `captcha_verifications` table are all gone.

- **Recovery alert email (H7 + I2 + I3):** The `recovery-alert` Edge
  Function sends an email when a recovery attempt is made. It is wired
  through a database trigger (`trigger_recovery_alert_webhook`, migrations
  `20270203` + `20270205`) that calls the Edge Function via `pg_net` on
  INSERT to `polaris_recovery_alerts`. The trigger never blocks a recovery:
  if the email call fails, it logs a WARNING and the alert row is saved
  (I2). The Edge Function has `verify_jwt = false` (the trigger cannot
  attach a JWT) and checks the mandatory `x-webhook-secret` header in
  constant time, refusing (HTTP 401) without it (I3). The owner must
  configure pg_net, two `app_settings` rows, four Edge Function secrets,
  and turn off Verify JWT before `enforce_recovery_delay` is turned on.
  See `docs/BREAK-GLASS.md` section 3 for the full setup order.

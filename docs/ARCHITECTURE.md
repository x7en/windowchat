# Architecture

A one-page map of the folders, the request flow, the three keys, and a short glossary.

## Folder map

```
src/
├── components/        React components (ChatRoom, PolarDashboard, LoginModal, …)
├── lib/               Pure logic and server functions
│   ├── chat.ts        Message send/fetch, media URL creation
│   ├── rooms.ts       Room join, password, read receipts, TOTP lookups
│   ├── roomCrypto.ts  AES-GCM encrypt/decrypt, key storage in IndexedDB
│   ├── roomAdmin.functions.ts  Server functions: delete room, cleanup, recovery codes, sessions
│   ├── admin.server.ts         Storage cleanup (service role), metrics collection
│   ├── totp.ts       TOTP secret generation, URI builder
│   ├── errors.ts     friendlyError — maps raw DB errors to user-safe text
│   ├── csp.ts        buildCsp — Content-Security-Policy header builder
│   ├── exifStrip.ts  Attachment sanitization (EXIF, magic-byte validation)
│   └── profiles.ts   Profile CRUD, avatar URL
├── integrations/
│   └── supabase/
│       ├── client.ts          Browser-side Supabase client
│       ├── client.server.ts   Server-side Supabase admin client (service role)
│       ├── types.ts           Generated database types
│       └── auth-middleware.ts requireSupabaseAuth middleware for server functions
├── routes/
│   ├── __root.tsx    Root layout: CSP headers, error boundary, QueryClient
│   ├── index.tsx     Main route: restores session, renders ChatRoom or LoginModal
│   └── sitemap[.]xml.ts  Sitemap route
└── server.ts         Nitro server: security headers, graceful shutdown, health check

supabase/migrations/  Database migrations (chronological, never edit applied ones)
tests/                PGlite-based tests (auto-delete, security, encryption, CSP, TOTP)
docs/                 SECURITY.md, OPERATIONS.md, WindowChat_Guide.md, and reference docs
```

## Request flow

```
Browser (React 19 + TanStack Router)
  │
  ├── Page request ──────────► TanStack Start server (Nitro)
  │                              ├── SSR with CSP nonce + security headers
  │                              └── Server functions (createServerFn)
  │                                    └──► Supabase (Auth + Postgres + Storage)
  │
  └── Realtime (WebSocket) ──► Supabase Realtime
       ├── presence-${roomId}  (private: who is online, typing)
       └── room-${roomId}      (private: INSERT/UPDATE/DELETE on messages)
```

## The three keys

| Key | What it is | Where it lives | Who sets it |
|-----|-----------|----------------|-------------|
| **Room encryption key** | AES-GCM symmetric key for message/media encryption | Browser IndexedDB (non-extractable CryptoKey) | Room admin generates it at room creation or rotation; shared with members via key packages |
| **Key A (Identity TOTP)** | 5-digit rotating code that becomes part of the room ID (e.g. `polaris-72943`) | `rooms.identity_totp_secret` (DB, not client-readable) | Room admin enrolls via authenticator app |
| **Key B (Password TOTP)** | 8-digit rotating code required to join the room | `rooms.totp_secret` (DB, not client-readable) | Room admin enrolls via authenticator app |

All three are independent. None is derived from another. The encryption key is separate from both TOTP secrets.

## Glossary

- **POLARIS** — the site-admin room. Membership in a room with `is_site_admin = true` grants site-admin privileges.
- **Recovery codes** — 10 one-time codes (H-4). Work immediately if you lose your authenticator. Must be confirmed saved before session timeouts activate.
- **Recovery phrase** — A fallback recovery path with a 24-hour delay. Stays available until recovery codes are confirmed.
- **Step-up auth** — Key B code required for sensitive actions (5 min validity) or critical actions (separate, 5 min, fresh code).
- **Admin session** — Server-side session (O-2): 20 min idle, 8h absolute. Log Off ends it on the server.
- **Quarantine** — Inactive users are marked (`pending_deletion_at`), then deleted after 14 days if still inactive.
- **PGlite** — In-memory Postgres used by tests. Cannot parse nested `$$` dollar-quoting (migration 18 is skipped in tests; its statements are re-issued with distinct tags in a later migration).

# Data Flow Diagram

This document maps where data flows in WindowChat — from the user's browser
through the server to Supabase, and back.

## High-Level Data Flow

```
                         ┌─────────────────────────────────┐
                         │           User Browser           │
                         │  ┌─────────────────────────────┐ │
                         │  │  React App (ChatRoom, etc.)  │ │
                         │  │  - Messages (encrypt/decrypt)│ │
                         │  │  - Keys (localStorage)       │ │
                         │  │  - Media (EXIF strip)        │ │
                         │  └──────────┬──────────────────┘ │
                         │             │                     │
                         │  ┌──────────▼──────────────────┐ │
                         │  │   TanStack Start Client      │ │
                         │  │   - Server function calls    │ │
                         │  │   - Supabase JS client       │ │
                         │  │   - Realtime subscriptions   │ │
                         │  └──┬────────┬──────────┬───────┘ │
                         └────┼────────┼──────────┼─────────┘
                              │        │          │
                    HTTPS     │        │          │ WebSocket (WSS)
                 ┌────────────▼──┐  ┌──▼──────┐  ┌▼──────────────┐
                 │  Node Server  │  │ Supabase│  │  Supabase     │
                 │  (Nitro SSR)  │  │ Postgres│  │  Realtime     │
                 │               │  │         │  │  (WebSockets) │
                 │  - SSR render │  │ Tables: │  │               │
                 │  - Server fns │  │ rooms   │  │  Subscriptions│
                 │  - Auth check │  │ messages│  │  on messages, │
                 │  - CSRF check │  │ profiles│  │  presence,    │
                 │  - Security   │  │ members │  │  typing       │
                 │    headers    │  │ bans    │  │               │
                 │  - /healthz   │  │ keys    │  │               │
                 └───────┬───────┘  └────┬────┘  └───────────────┘
                         │               │
                         │    Service    │
                         │    Role Key   │
                         │    (server    │
                         │     only)     │
                         │               │
                 ┌───────▼───────────────▼──┐
                 │    Supabase Storage       │
                 │    (S3-backed)            │
                 │                          │
                 │  - Media files           │
                 │  - Avatars               │
                 │  - Signed URLs (300s TTL)│
                 └──────────────────────────┘
```

## Data Flow Details

### 1. Page Load (SSR)

```
Browser ──GET /──▶ Node Server ──verify JWT──▶ Supabase Postgres
                     │                              │
                     │◀─── user data ───────────────│
                     │
                     │──render HTML──▶ Browser
```

**Data involved:** Auth JWT (cookie), user profile, room membership.
**Encryption:** TLS (HTTPS). No message content in SSR.

### 2. Send Text Message

```
Browser ──encrypt(plaintext, roomKey)──▶ ciphertext
         ──server fn: sendMessage()──▶ Node Server ──INSERT──▶ Postgres
                                                               │
                                                               ──Realtime broadcast──▶ Other browsers
```

**Data involved:** Message content (encrypted before leaving browser).
**Server sees:** Ciphertext only (if encryption enabled).

### 3. Upload Media

```
Browser ──sanitizeAttachment(file)──▶ clean file
         ──encrypt(cleanFile, roomKey)──▶ encrypted blob (if encrypted)
         ──upload to Storage──▶ Supabase Storage ──path──▶ Browser
         ──server fn: sendMessage(roomId, path)──▶ Node Server ──INSERT──▶ Postgres
```

**Data involved:** File content (sanitized + optionally encrypted).
**Server sees:** File bytes (if unencrypted) or ciphertext (if encrypted).
**Storage sees:** Same as server — encrypted or raw file.

### 4. Fetch Messages

```
Browser ──server fn: fetchMessages(roomId)──▶ Node Server ──SELECT──▶ Postgres
                                                                     │
                                                                     ──rows──▶ Node Server
                                                                               │
                                                                               ──rows──▶ Browser
Browser ──decrypt(ciphertext, roomKey)──▶ plaintext
```

**Data involved:** Message rows (ciphertext + metadata).
**Server sees:** Ciphertext (passes through without decrypting).

### 5. Realtime Message Delivery

```
Supabase Postgres ──INSERT message──▶ Supabase Realtime
                                          │
                                          ──WebSocket push──▶ All member browsers
Browser ──decrypt(ciphertext, roomKey)──▶ plaintext ──▶ render
```

**Data involved:** New message row (ciphertext).
**WebSocket carries:** Ciphertext + metadata. Realtime server cannot decrypt.

### 6. Presence Ping

```
Browser ──server fn: updatePresence(roomId)──▶ Node Server ──UPDATE──▶ Postgres
    (every 30s)                                                profiles.last_seen_at
```

**Data involved:** `last_seen_at` timestamp, room membership check.
**Server sees:** User is active in room X.

### 7. Key Distribution (New Device)

```
Sender Browser ──ECDH encrypt(roomKey, recipientPublicKey)──▶ key package
                 ──INSERT key_package──▶ Postgres
Recipient Browser ──SELECT key_packages(recipient=self)──▶ Postgres
                  ──ECDH decrypt(encryptedKey, privateKey)──▶ roomKey
                  ──store roomKey in localStorage
```

**Data involved:** ECDH-encrypted room key.
**Server sees:** Encrypted key package (cannot decrypt without recipient's private key).

### 8. Auth Flow

```
Browser ──anon signIn──▶ Supabase Auth ──JWT──▶ Browser
         ──JWT in cookie──▶ Node Server ──verify──▶ Supabase Auth
```

**Data involved:** Anonymous JWT (no email, no phone).
**Cookie:** HttpOnly, Secure (managed by Supabase Auth).

### 9. Health Check

```
Load Balancer / Docker ──GET /healthz──▶ Node Server ──200 JSON──▶ back
```

**Data involved:** Uptime, entry module load status.
**No Supabase call** — intentionally lightweight.

## Data Storage Locations

| Data                 | Browser localStorage | Server (env)  | Supabase DB               | Supabase Storage      |
| -------------------- | -------------------- | ------------- | ------------------------- | --------------------- |
| Room encryption keys | ✅ `encKey:<roomId>` | ❌            | ❌                        | ❌                    |
| ECDH private key     | ✅ `privateKey`      | ❌            | ❌                        | ❌                    |
| Anonymous session    | ✅ + cookie          | ❌            | ✅ auth.users             | ❌                    |
| Room metadata        | ❌                   | ❌            | ✅ rooms                  | ❌                    |
| Messages (encrypted) | ❌                   | ❌            | ✅ messages (ciphertext)  | ❌                    |
| Media files          | ❌                   | ❌            | ✅ messages.media_path    | ✅ (encrypted or raw) |
| Profiles             | ❌                   | ❌            | ✅ profiles               | ✅ (avatars)          |
| TOTP secrets         | ❌                   | ❌            | ✅ rooms (plaintext text) | ❌                    |
| Service role key     | ❌                   | ✅ (env only) | ❌                        | ❌                    |
| Recovery hashes      | ❌                   | ❌            | ✅ rooms (bcrypt)         | ❌                    |

## Data That Never Leaves the Browser

- **Room encryption keys** — generated, stored, and used entirely in the
  browser. Never sent to the server (except when manually shared by the user
  or distributed via ECDH key packages).
- **ECDH private keys** — generated and stored in the browser. The public
  key is uploaded; the private key never leaves.
- **Decrypted message content** — plaintext only exists transiently in
  memory after decryption. Never persisted to disk or server.

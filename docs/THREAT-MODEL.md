# Threat Model

This document describes the threat model for WindowChat, including assets,
threat actors, attack surfaces, and mitigations.

## Assets

| Asset                     | Location                              | Value                                  |
| ------------------------- | ------------------------------------- | -------------------------------------- |
| Room encryption keys      | Browser localStorage (per-room)       | HIGH — decrypts all room messages      |
| ECDH private keys         | Browser localStorage (extractable)    | HIGH — impersonation, key interception |
| Anonymous identity (UUID) | Browser localStorage + auth cookie    | MEDIUM — tied to room memberships      |
| Room passwords            | Supabase DB (bcrypt hash)             | MEDIUM — room access                   |
| Recovery phrases          | Supabase DB (bcrypt hash)             | HIGH — admin reclaim, TOTP bypass      |
| TOTP secrets              | Supabase DB (plaintext text)          | HIGH — POLARIS access                  |
| Messages                  | Supabase DB (ciphertext or plaintext) | HIGH — conversation content            |
| User profiles             | Supabase DB                           | LOW — display name, bio, avatar        |
| Service role key          | Server env (never client)             | CRITICAL — bypasses all RLS            |
| Media attachments         | Supabase Storage (encrypted or raw)   | MEDIUM — uploaded files                |

## Threat Actors

### 1. External Attacker (No Account)

- **Capabilities**: Can attempt to join rooms, guess room IDs, probe endpoints
- **Blocked by**: Password protection, rate limiting, RLS, CSP

### 2. Authenticated User (Anonymous Account)

- **Capabilities**: Can create rooms, join public rooms, enumerate room names
  via `rooms_public` view
- **Blocked by**: RLS (can only read own data + roommate data), rate limiting

### 3. Room Member

- **Capabilities**: Can read room messages, send messages, upload media,
  see other members' profiles
- **Blocked by**: Encryption (can't read encrypted rooms without key),
  EXIF stripping, magic-byte validation, SVG blocking

### 4. Malicious Room Member

- **Capabilities**: Can attempt XSS via message content (blocked by React
  escaping), upload malicious files (blocked by SVG block + magic bytes),
  attempt to enumerate other rooms
- **Blocked by**: CSP with nonces, React's default HTML escaping, file
  type validation, RLS

### 5. Compromised Browser (XSS)

- **Capabilities**: If XSS succeeds, can read localStorage (encryption keys,
  private keys, session), send messages as the user
- **Blocked by**: Strict CSP (`script-src` with nonce + `strict-dynamic`,
  no `unsafe-inline`), no `dangerouslySetInnerHTML` in app code, SVG
  uploads blocked
- **Residual risk**: If an XSS bypass is found, all localStorage keys are
  compromised (known risk A8 in SECURITY-TODO)

### 6. Server-Side Compromise

- **Capabilities**: If the server is compromised, the attacker has the
  service role key (bypasses all RLS), can read all data including TOTP
  secrets and recovery hashes
- **Mitigations**: Service role key never exposed to client, server code
  reviewed, env vars in secret store (not Git)
- **Residual risk**: Server can read unencrypted messages, TOTP secrets,
  and recovery hashes. Encrypted messages are safe (key is in browser only).

### 7. Supabase Infrastructure Compromise

- **Capabilities**: Full database and storage access
- **Mitigations**: None at the application level — relies on Supabase's
  security. Encrypted messages remain safe (keys are in browsers).

## Attack Surfaces

### 1. Authentication

- **Attack**: Brute-force room passwords, TOTP codes, recovery phrases
- **Mitigation**: Rate limiting per (room, user), bcrypt hashing,
  auth_attempts cleanup
- **Gap (A5)**: Rate limit is per-user, not per-IP or per-room — an
  attacker with many anonymous sessions gets more attempts

### 2. Message Content

- **Attack**: XSS via message text or media
- **Mitigation**: React escapes HTML by default, CSP blocks inline scripts,
  SVG uploads blocked, file magic-byte validation
- **Gap**: No CSP violation reporting endpoint (A28)

### 3. File Uploads

- **Attack**: Malicious files (SVG XSS, EXIF data leak, malware)
- **Mitigation**: EXIF stripping, magic-byte validation, SVG/HTML blocking,
  10 MB size limit, signed URLs with 300s TTL
- **Gap**: No malware scanning (A42), no content scanning

### 4. Realtime

- **Attack**: Replay attacks, message injection, typing indicator spam
- **Mitigation**: Supabase Realtime auth, RLS on realtime payloads
- **Gap**: No nonces/timestamps on broadcasts (A34), no debounce on typing
  indicator (performance issue)

### 5. Encryption

- **Attack**: Key theft from localStorage, key rotation abuse
- **Mitigation**: AES-GCM 256 (authenticated encryption), ECDH P-256 key
  exchange, CSP prevents XSS
- **Gap**: Keys are extractable in localStorage (A8), no sender signatures
  (A10), key rotation doesn't verify old key ownership (A18)

### 6. Database

- **Attack**: SQL injection, RLS bypass, enumeration
- **Mitigation**: Parameterized queries (all SECURITY DEFINER functions),
  RLS on all tables, `search_path = ''` on all functions
- **Gap**: `rooms_public` view exposes room names (A4), TOTP secrets
  stored as plaintext (A2)

## STRIDE Analysis

| Threat                     | Type                    | Mitigation Status                                         |
| -------------------------- | ----------------------- | --------------------------------------------------------- |
| **S**poofing               | Fake user identity      | ✅ Anonymous auth via Supabase JWT                        |
| **T**ampering              | Message tampering       | ✅ AES-GCM authentication, ⚠️ No sender signatures        |
| **R**epudiation            | Deny sending a message  | ⚠️ No audit log, no signatures                            |
| **I**nfo Disclosure        | Read others' messages   | ✅ RLS + encryption, ⚠️ Plaintext messages if unencrypted |
| **D**oS                    | Flood messages/joins    | ⚠️ Rate limiting is per-user, not per-IP                  |
| **E**levation of Privilege | Become admin/site admin | ✅ Server-side checks, SECURITY DEFINER functions         |

## Priority Mitigations

Based on this threat model, the highest-priority security improvements are:

1. **Move keys to non-extractable IndexedDB** (A8) — eliminates the biggest
   residual XSS risk
2. **Encrypt TOTP secrets at rest** (A2) — protects against DB compromise
3. **Add per-IP rate limiting** (A14) — prevents brute-force with many sessions
4. **Add audit logging** (A13) — enables incident investigation
5. **Remove room names from `rooms_public`** (A4) — prevents enumeration

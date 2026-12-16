# Security Risk Log — WindowChat

Last updated: 2026-12-16. Cross-references `docs/SECURITY-TODO.md` (the
triage of the external audit) and `docs/BUG-LOG.md` (functional bugs with
security impact).

Each risk has: **ID**, **severity**, **status** (open/mitigated/fixed),
**what**, **how it's exploited**, **what stops it today**, and **the fix**.

---

## S1. Rate limiter is a room-wide denial of service
**Severity:** HIGH · **Status:** OPEN · **Audit ref:** A1

**What:** `join_room()` and `reclaim_admin()` count attempts per `room_id`,
not per caller. The attempt row is inserted *before* password verification.

**Exploit:** 10 requests (valid or invalid) lock the room for everyone for
10 minutes. This also happens by accident — 10 legitimate joins in 10
minutes lock the room.

**What stops it today:** Nothing. `rateLimited()` in `admin.server.ts` is
dead code (B10).

**Fix:** Rate-limit per `auth.uid()`. Record only failed attempts. Add an
index and cleanup on `auth_attempts`.

---

## S2. Room encryption can be toggled off after creation
**Severity:** HIGH · **Status:** OPEN · **Audit ref:** A2

**What:** `set_room_encryption()` lets an admin turn encryption off. Messages
sent afterwards are plaintext in PostgreSQL.

**Exploit:** An admin (or anyone who reclaimed admin via recovery phrase)
disables encryption. Messages are stored unencrypted. Re-enabling generates
a new key (B8), stranding older messages.

**What stops it today:** Nothing.

**Fix:** Make encryption immutable. Remove `set_room_encryption()` or restrict
it to enabling-only (never disabling).

---

## S3. Encryption key has no backup or import path
**Severity:** HIGH · **Status:** OPEN · **Audit ref:** C4

**What:** Keys are stored only in `localStorage` under `encKey:<roomId>`.
There is no import flow.

**Exploit:** Not an exploit — a failure mode. Lost browser = lost history.
No recovery without the original key.

**What stops it today:** "Show encryption key" lets a user copy it manually,
but there's no import side.

**Fix:** Add a key import dialog. Optionally prompt the user to back up
their key on first room creation.

---

## S4. Any signed-in user can enumerate room names
**Severity:** MEDIUM · **Status:** OPEN · **Audit ref:** A4

**What:** `rooms_public` view is readable by `authenticated`. `getRoom()`
queries it by id. Room contents are RLS-protected, but names and existence
are not.

**Exploit:** An attacker guesses or brute-forces room IDs to discover names
like `admin-dashboard-9000` or `our-memories`.

**What stops it today:** Room names are slugified and not sequential, so
guessing is not trivial. But nothing enforces unguessability.

**Fix:** Only return room details to members, or accept public names and
document it. Either is defensible; silence is not.

---

## S5. Keys stored in localStorage as raw base64 strings
**Severity:** MEDIUM · **Status:** OPEN · **Audit ref:** A8

**What:** `storeRoomKey()` writes the raw key to `localStorage`. Any XSS on
the app origin reads all keys.

**Exploit:** A single XSS (dependency, uploaded file, third-party script)
extracts every room key, giving full access to all message history.

**What stops it today:** No CSP header (S9). The `assertSendable` guard
prevents plaintext writes but doesn't protect stored keys.

**Fix:** Non-extractable `CryptoKey` handles in IndexedDB. Add a CSP (S9).

---

## S6. No Content-Security-Policy or security headers
**Severity:** MEDIUM · **Status:** OPEN · **Audit ref:** A9

**What:** No CSP, no `X-Content-Type-Options`, no `Referrer-Policy`.

**Exploit:** Without CSP, any injected script runs with full access to
`localStorage` (S5), the Supabase client, and the session token.

**What stops it today:** TanStack Start's `importProtection` blocks
cross-origin imports. That's a narrow guard, not a CSP.

**Fix:** Add a CSP meta tag or header: `default-src 'self'; script-src 'self';
connect-src 'self' *.supabase.co; img-src 'self' data: blob:; media-src 'self' blob:;`

---

## S7. Staff account enumeration via `is_site_admin_user`
**Severity:** MEDIUM · **Status:** OPEN · **Audit ref:** A3

**What:** `is_site_admin_user(p_user_id uuid)` accepts an arbitrary user id
and is executable by `authenticated`.

**Exploit:** A caller tests whether any given account is an administrator.

**What stops it today:** The function is `SECURITY DEFINER` and returns only
boolean. The information leak is who-is-admin, not what-admin-can-do.

**Fix:** Drop the parameter; evaluate only for `auth.uid()`.

---

## S8. Invite text bundles room ID, password, and encryption key
**Severity:** MEDIUM · **Status:** OPEN · **Audit ref:** A6

**What:** `formatInvite()` in `LoginModal.tsx` puts everything in one string.

**Exploit:** Whoever holds the invite can enter the room AND decrypt all
history. This is how a key was exposed in this conversation earlier.

**What stops it today:** User education (the invite text says to share
carefully). No code enforcement.

**Fix:** Split the UI: room credentials in one dialog, encryption key in a
separate one with out-of-band transfer guidance.

---

## S9. Metadata is stored in cleartext
**Severity:** MEDIUM · **Status:** OPEN · **Audit ref:** A7

**What:** `sender_name`, `sender_user_id`, `created_at`, `file_size`,
`duration_seconds` are unencrypted in PostgreSQL.

**Exploit:** A database observer learns who talked to whom, when, and how
much — without reading a word of content.

**What stops it today:** RLS prevents non-members from reading the rows.
But the database host (Supabase) can see everything.

**Fix:** Move metadata inside the encrypted payload. Requires a data
migration for existing rows.

---

## S10. No sender signatures (impersonation within a room)
**Severity:** LOW · **Status:** OPEN · **Audit ref:** A10

**What:** AES-GCM is symmetric. Every member shares the same key.
`sender_name` is client-supplied.

**Exploit:** Any member can craft a message claiming to be from another
member.

**What stops it today:** `sender_user_id = auth.uid()` is enforced by RLS
on insert, so the *user id* is honest. Only the *display name* is spoofable.

**Fix:** Ed25519 per-profile signing keys. Messages signed by the sender's
private key, verified by the recipient. This is a feature, not a patch.

---

## S11. Avatar signed URLs outlive membership (300s TTL)
**Severity:** LOW · **Status:** OPEN · **Audit ref:** A11

**What:** Avatar signed URLs have a 300-second TTL. A removed member keeps
access to already-fetched profile photos until expiry.

**Fix:** Reduce TTL to 60s, or fetch avatars through authenticated client
calls.

---

## S12. Exposed encryption key `rYrTdFn8…`
**Severity:** HIGH (for that room only) · **Status:** DEFERRED

**What:** The user pasted a room encryption key into this chat. Anyone with
access to the conversation log can decrypt that room's entire history.

**What stops it today:** The key was for the old Lovable room, not the new
site. The imported room (`our-memories`) uses a fresh key.

**Fix:** Rotate the old key (re-encrypt that room's history under a new key)
and delete the key from any place it was stored. Deferred by the user.

---

## Debunked findings (from the external audit)

These were reported but do not exist in this codebase. See `SECURITY-TODO.md`
section B for the full verification.

- **"NULL bypass in reclaim_admin"** — the code uses `IS DISTINCT FROM`,
  which is null-safe. A null recovery hash short-circuits first.
- **"Passwordless site-admin room"** — `CHECK (NOT is_site_admin OR
  password_hash IS NOT NULL)` prevents it.
- **"Fail-open text sending"** — `assertSendable()` already blocks this.
- **"Critical CVE in seroval"** — we're on 1.9.1; the advisory covers
  `<= 1.5.2`.
- **"Critical CVE in @tanstack/react-start"** — we're on 1.170.1; the
  advisory covers `< 1.168.60`, and Vercel blocked the vulnerable version.

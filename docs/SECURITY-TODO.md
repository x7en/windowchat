# Security triage — audit findings vs. this codebase

Written 2026-12-13, before the merge to `main`. Every finding below was checked
against the code in this repository and the live database
`[REDACTED-PROJECT-REF]`, not against a description of it.

Reason for writing this down: a security fix without a recorded rationale gets
"cleaned up" later by someone who does not know why it exists. Each entry states
what was actually checked, so a future reader can re-check it.

Status: **partially addressed — see the status markers on each item below.**
This document was written on 2026-12-13 as the agreed work queue after the
migration merge. Several items have since been fixed; each entry's status
reflects the current state.

---

## A. Confirmed and open

### A1. HIGH — Rate limiter is a room-wide denial of service

`public.join_room()`, `public.reclaim_admin()`, `public.auth_attempts`

Verified in the baseline SQL:

```sql
IF (SELECT count(*) FROM public.auth_attempts WHERE room_id = v_id
    AND attempted_at > now() - interval '10 minutes') >= 10 THEN RETURN false; END IF;
INSERT INTO public.auth_attempts (room_id) VALUES (v_id);   -- before verification
```

Three separate defects:

1. The counter is per **room**, so one attacker locks the room for everyone.
2. The attempt is recorded **before** the password is checked, so even _successful_
   joins count. Ten legitimate joins in ten minutes lock the room by themselves.
3. `auth_attempts` has no index and no cleanup, so the table grows forever.

Exploitable by any signed-in user; anonymous sign-up is enabled, so that is anyone.
Cheap to fix and worth doing first.

Fix: rate-limit per `auth.uid()`, record only failed attempts, add an index and a
cleanup path.

### A2. HIGH — Room encryption can be switched off after creation

`public.set_room_encryption()`, `Encryption: On/Off` button

Confirmed. A room admin can turn encryption off; messages sent afterwards are
stored in cleartext. Turning it back on does not make those readable-only-by-key.
The interface gives a false impression of continuous protection.

Fix: make encryption immutable at creation, or at minimum keep a permanent
`was_ever_encrypted` banner on affected history (the column already exists).

Note: toggling also **generates a new key**, silently stranding every older
message. That is worse than the cleartext issue and is not mentioned in the audit.

### A3. MEDIUM — Any signed-in user can enumerate staff accounts

`public.is_site_admin_user(p_user_id uuid)` is granted to `authenticated`.

Confirmed: the parameter accepts an arbitrary user id, so callers can test whether
any given account is an administrator.

Fix: drop the parameter, evaluate only for `auth.uid()`.

### A4. MEDIUM — Room names are enumerable by any signed-in user

`public.rooms_public`, `getRoom()` — _not in the audit; found here._

`rooms_public` is `security_invoker` and readable by `authenticated`. Room
**contents** are correctly protected by RLS, but names and existence are not. The
old app relied on unguessable names; nothing enforces that here.

Fix options: keep names private (only return a room to a member), or explicitly
accept public names and document it. Either is defensible; silence is not.

### A5. MEDIUM — No per-attempt limit on room passwords

`rateLimited()` in `src/lib/admin.server.ts` is **never called** — dead code.

Confirmed by grep: no call site anywhere. So beyond the 10-per-room lockout, there
is no limit on password guessing against a room. bcrypt slows it down, it does not
stop it.

### A6. MEDIUM — Invite text bundles everything needed to read the room

`formatInvite()` in `src/components/LoginModal.tsx`

Confirmed: one string containing room id, password **and** encryption key. Whoever
holds it can enter _and_ decrypt all history. This is how the key in this
conversation got exposed.

Fix: share credentials and key separately, with guidance on out-of-band transfer.

### A7. MEDIUM — Metadata is cleartext

`public.messages`, `public.profiles`

Confirmed: `sender_name`, `sender_user_id`, `created_at`, `file_size`,
`duration_seconds` are stored in the clear. An observer learns who talked to whom,
when, how much, and for how long, without reading a word.

Fix (if wanted): move those fields inside the ciphertext envelope. This is a schema
change with a migration path for existing rows — do it deliberately or not at all.

### A8. MEDIUM — Keys live in localStorage as raw base64

`src/lib/roomCrypto.ts`

Confirmed. Any XSS on the app origin inherits every room key. Also: keys are
extractable strings, so they can be copied off the device by script or DevTools.

Fix: non-extractable `CryptoKey` handles in IndexedDB; or in-memory only, requiring
the key on each visit.

### A9. MEDIUM — No Content-Security-Policy or security headers

_Not in the audit; found here._

Confirmed: no CSP, no `X-Content-Type-Options`, no `Referrer-Policy`. Given A8,
a CSP is the single cheapest mitigation for the entire XSS class.

### A10. LOW — No sender signatures

`sender_name` is client-supplied, so any member can post as another member.
Confirmed. Inherent to a shared-symmetric-key design. Fixing it properly means
Ed25519 identity keys per profile — a real feature, not a patch.

### A11. LOW — Avatar signed URLs outlive membership

Signed URLs carry a 300 s TTL. A removed member keeps access to already-fetched
media until expiry. Real, small.

---

## B. Already fixed — do not "fix" again

### B1. Reflected XSS in `@tanstack/react-start` — FIXED

Upgraded to `1.170.1`. The advisory (GHSA-qx66-fv34-fjm8, CVSS 9.3) covers
`< 1.168.60`. Vercel **refused to deploy** the vulnerable version; that is what
forced the upgrade. Do not accept the audit's suggested `@tanstack/react-start@1.168.60`
— it is the minimum patched version, and we are ahead of it.

### B2. `seroval` deserialization (GHSA-mv8w-475r-vwqw, CVSS 9.8) — FIXED

That advisory covers `<= 1.5.2`, patched in `1.5.3`. Installed here: **1.9.1**.
The audit's `npm update seroval` is harmless but unnecessary.

### B3. Fail-open text sending in encrypted rooms — FIXED

The audit quotes `plain && input.key ? encryptText(...) : plain`, which is the
**old** code. Current `sendMessage()` calls `assertSendable()`, which throws when
the room is encrypted and no key is present. Covered by tests in
`tests/send-guard.test.mjs`. A database-side ciphertext check is still worth adding
as defence in depth (tracked as C1).

### B4. Passwordless site-admin room — CANNOT EXIST

The schema enforces `CHECK (NOT is_site_admin OR password_hash IS NOT NULL)`, so a
room flagged `is_site_admin` without a password is rejected by Postgres. The reported
exploit ("join `admin-dasboard-900` with an empty password") is not possible: that
room no longer exists, and could never have held admin status without a password.

The **architectural** concern underneath is valid and kept as A2/C2: site-admin is
still tied to room membership, so whoever learns that one room's password holds
site-wide delete power. Moving admin to a `user_roles` table is the right long-term
answer.

### B5. NULL bypass in `reclaim_admin` — NOT PRESENT

Reported as a critical auth bypass via `crypt(...) != v_hash` returning NULL. The
code in this repository does not do that:

```sql
IF v_hash IS NULL OR extensions.crypt(p_recovery_phrase, v_hash) IS DISTINCT FROM v_hash THEN
  RETURN false;
```

`IS DISTINCT FROM` is null-safe, and a null recovery hash short-circuits first. I
checked this specifically because it was reported as critical; it is a false
positive against this baseline. **Do not "fix" it by rewriting the comparison** —
any change here removes a correct NULL-safe check.

---

## C. Accepted, deferred (not now)

- **C1.** Database-side ciphertext check on `messages` when the room is encrypted.
- **C2.** Move site administration out of `rooms` into `user_roles`, or gate it
  behind a server-side secret. Larger redesign.
- **C3.** Metadata minimisation (A7) — needs a data migration.
- **C4.** Key backup: **there is no way to import a key on a new device.** Only
  "Show encryption key" exists. Losing a browser loses the history. This is absent
  from the audit and is arguably the most damaging gap in practice.
- **C5.** Round two of stored-XSS hardening: block `.svg`/`.html` uploads and force
  `Content-Disposition: attachment` on downloads.

Note on the audit's XSS severity claim: attachment links point at
`*.supabase.co`, a **different origin** from the app. A script inside an uploaded
SVG therefore cannot read `windowchat.vercel.app`'s localStorage, so "steals all
encryption keys" overstates it. It is still worth blocking — the real risks are
phishing, a hostile file hosted under your project's name, and XSS on the storage
subdomain itself.

---

## D. How these were checked

- SQL functions: read from `supabase/migrations/20261212000000_windowchat.sql`,
  and their live privileges confirmed via `pg_proc` / `has_function_privilege`.
- Dependency versions: read from `node_modules/<pkg>/package.json` after a
  `npm ci` install of the committed `package-lock.json`.
- Advisories: read from the published GitHub advisory pages, including affected
  and patched version ranges.
- Client code: read directly; `assertSendable` and its tests run in CI.

If a future audit disputes an entry here, re-check it before changing code. Two of
the reported "critical" issues were conditions that this codebase does not have.

# PR #62 — Complete Change Manifest

**Branch:** `arena/3971b017-windowchat`
**PR:** https://github.com/x7en/windowchat/pull/62
**Base:** `d6728c0` (main, after B-4 refactor squash merge)
**Head:** `752f3a9`
**Date:** 2026-12-12
**Checks:** 6/6 pass (CodeQL, CI, Security audit, Vercel ×2, CodeQL default setup)
**Tests:** 225 pass, 0 fail · tsc clean · build clean · lint 0 errors

---

## 1. Everything That Changed

### Part A — CodeQL Workflow Fixes (commits `e4fcc7d`, `3ba5d35`, `752f3a9`)

| File | Change |
|------|--------|
| `.github/workflows/codeql.yml` | Rewritten: `checkout@v5`, `codeql-action/init@v4`, `analyze@v4` with direct SARIF upload (no more split analyze/upload-sarif with `continue-on-error`). Uses `output: codeql-results` (workspace-relative). `upload-artifact@v6` archives SARIF. |
| `.github/workflows/ci.yml` | `checkout@v4` → `@v5`, `setup-node@v4` → `@v5` (both Node 24 runtime). |
| `src/routes/__root.tsx` | `crossorigin` → `crossOrigin` (React DOM property must be camelCase). |
| `src/components/AudioVisualizer.tsx` | Removed unused `eslint-disable` directive. |

### Part B — Batch 9: M-7, M-8, M-10, M-4 + Item 33 (commits `a04e830`, `b8d607d`)

#### New files

| File | Lines | Purpose |
|------|-------|---------|
| `src/lib/keyStore.ts` | 86 | IndexedDB wrapper for storing non-extractable `CryptoKey` objects. |
| `src/lib/captcha.ts` | 139 | Cloudflare Turnstile client: script loader, widget renderer, token verifier. |
| `src/components/CaptchaGate.tsx` | 109 | React component: renders Turnstile widget, verifies token, calls `onVerified`. |
| `supabase/functions/verify-captcha/index.ts` | 126 | Edge Function: verifies Turnstile token with Cloudflare, records in `captcha_verifications`. |
| `supabase/migrations/20270107000000_batch9_message_signing.sql` | 72 | M-7/M-8 columns + updated `distribute_key_packages` RPC. |
| `supabase/migrations/20270108000000_batch9_ip_rate_limits.sql` | 286 | M-10/M-4 tables + functions: IP rate limits, IP bans, CAPTCHA table, updated `join_room`/`kick_room_member`. |

#### Modified files

| File | Change |
|------|--------|
| `src/lib/userKeys.ts` | **Major rewrite (130→253 lines).** ECDH private key now stored as non-extractable `CryptoKey` in IndexedDB (was extractable PKCS8 base64 in localStorage). Added ECDSA signing key pair (`ensureUserSigningKey`, `signMessage`, `verifyMessageSignature`). Added `fetchSigningPublicKeys` for batch key fetch. Added `clearUserKeys` for sign-out. Legacy localStorage keys auto-migrated to IndexedDB. |
| `src/lib/keyDistribution.ts` | `distributeKey` now signs each package (`ephemeralPubBase64 + recipientId`) with admin's ECDSA key. `KeyPackage` interface gains `distribution_signature`. `fetchMyKeyPackages` selects the new column. Admin user ID is now used (was `_adminUserId`, unused). |
| `src/lib/chat.ts` | `sendMessage` accepts optional `signingKey` param. When provided, signs the stored content (ciphertext) and inserts `sender_signature`. Signing failure is non-fatal (message sends unsigned). |
| `src/lib/rooms.ts` | `ensureAnonSession` calls `can_create_anon_session()` RPC before `signInAnonymously()`. If rate-limited, throws a user-friendly error. Other RPC failures fail open. |
| `src/components/ChatRoom.tsx` | Initializes ECDSA signing key on mount. Passes `signingKey` to both `sendMessage` calls. Fetches signing public keys for message senders. Verifies signatures async, shows ✓ (verified) / ⚠ (unverified) indicators next to sender name. |
| `src/routes/index.tsx` | CAPTCHA gate: checks for existing session first. If none and CAPTCHA is enabled (`VITE_TURNSTILE_SITE_KEY` set), shows `CaptchaGate` before creating anonymous session. If CAPTCHA not configured, skips entirely (fail-open). |
| `src/types.ts` | `ChatMessage` gains `sender_signature?: string \| null`. |
| `src/integrations/supabase/types.ts` | Added `sender_signature` (messages), `signing_public_key` (user_public_keys), `distribution_signature` (key_packages), `join_ip` (room_members). New tables: `room_ip_bans`, `ip_rate_limits`, `captcha_verifications`. New RPCs: `can_create_anon_session`, `check_ip_rate_limit`, `get_client_ip`, `unban_room_ip`, `admin_list_ip_bans`. |
| `src/styles-base.css` | CAPTCHA gate styles (`.captcha-gate__*`). |
| `src/styles-chat.css` | Signature verification indicators (`.win-sig-verified`, `.win-sig-unverified`). |
| `supabase/migrations/20270106000000_baseline_schema.sql` | Batch 9 changes appended to baseline (289 lines added): new tables, columns, functions, updated `join_room`/`kick_room_member`/`distribute_key_packages`. This keeps the baseline as the single source of truth for fresh installs and tests. |
| `tests/security-audit.test.mjs` | Added `challenges.cloudflare.com` to allowed external hosts list. |
| `docs/SECURITY.md` | Removed M-4/M-7/M-8/M-10 from "deferred" list. Added "Batch 9 — COMPLETED" section documenting all changes. |

---

## 2. Database Migrations to Apply on Live Supabase

**Two migrations must be applied to the live DB before deploying the code.** Apply in this order:

### Migration 1: `20270107000000_batch9_message_signing.sql`

```
ALTER TABLE messages ADD COLUMN sender_signature text;
ALTER TABLE key_packages ADD COLUMN distribution_signature text;
ALTER TABLE user_public_keys ADD COLUMN signing_public_key text;
-- Column-level GRANTs on user_public_keys
-- Updated distribute_key_packages function (stores distribution_signature)
```

**Risk:** The `GRANT` changes narrow `user_public_keys` from table-level to column-level. If any existing code or function selects columns not in the grant list, it will break. All three columns (`user_id`, `public_key`, `signing_public_key`) are granted, so this is safe — but verify no other columns exist on the live table.

### Migration 2: `20270108000000_batch9_ip_rate_limits.sql`

```
CREATE FUNCTION get_client_ip()          -- extracts IP from X-Forwarded-For
CREATE TABLE ip_rate_limits              -- per-IP attempt tracking
CREATE TABLE room_ip_bans                -- IP-based room bans
ALTER TABLE room_members ADD join_ip     -- records IP at join time
CREATE FUNCTION check_ip_rate_limit()    -- generic IP rate limiter
CREATE FUNCTION can_create_anon_session()-- pre-check for anon sign-in
CREATE TABLE captcha_verifications       -- CAPTCHA token replay prevention
-- Updated kick_room_member (also bans IP)
-- Updated join_room (IP rate limit + IP ban check + records join_ip)
CREATE FUNCTION unban_room_ip()          -- admin lifts IP ban
CREATE FUNCTION admin_list_ip_bans()     -- admin lists IP bans
```

**Risk:** `join_room` and `kick_room_member` are replaced with new versions that call `get_client_ip()` and `check_ip_rate_limit()`. If these functions fail (e.g., `current_setting('request.headers', true)` behaves differently on your Supabase version), **all room joins will fail**. Test the `get_client_ip()` function on the live DB first:

```sql
SELECT public.get_client_ip();
-- Should return an inet or NULL, not an error.
```

### Migration order is critical

The baseline schema (`20270106000000_baseline_schema.sql`) already includes all Batch 9 changes. If you ever reset the DB from the baseline, you do **not** need to apply the two batch9 migrations separately — they're already in the baseline. The two standalone migrations exist only for applying to the **live DB** which already has the pre-Batch-9 baseline.

---

## 3. What Might Break

Ordered by severity (highest first).

### 🔴 HIGH — Deploying code before migrations will break room joins

The updated `join_room` function calls `check_ip_rate_limit()` and references `room_ip_bans`. If the code is deployed but the migration isn't applied, the old `join_room` function is still in place — **the code calls `can_create_anon_session()` RPC which doesn't exist yet**. This is handled gracefully (try/catch fails open), but the IP ban checks in `join_room` won't exist until the migration runs.

**Mitigation:** Apply both migrations to the live DB **before** deploying the code.

### 🔴 HIGH — IndexedDB unavailability breaks encrypted rooms

Private ECDH keys are now stored in IndexedDB, not localStorage. In some browsers' private/incognito mode, IndexedDB is ephemeral or throws. If `putKey()` fails, `ensureUserKeyPair()` throws, and the user **cannot enter encrypted rooms**.

**Mitigation:** The error propagates to the UI as a generic "Something went wrong" message. Consider adding a fallback or user-facing error message explaining that private browsing mode is unsupported for encrypted rooms.

### 🟡 MEDIUM — Key loss after IndexedDB migration

When a user with a legacy localStorage key loads the new code:
1. The extractable key is imported as non-extractable into IndexedDB.
2. The localStorage copy (`userEcdhPriv:`) is **deleted**.

If IndexedDB is later cleared (browser data clear, different device, etc.), the private key is **gone permanently**. The user gets a new key pair, but can't decrypt key packages sent to their old public key. An admin would need to re-distribute the room key to the new key.

**Mitigation:** This only affects existing users with old keys. New users get non-extractable keys from the start (no migration). The public key in `user_public_keys` is unchanged, so the admin's distribute UI still shows them as a recipient.

### 🟡 MEDIUM — `ip_rate_limits` and `captcha_verifications` tables grow unbounded

Every `join_room` call and every `can_create_anon_session()` call inserts a row into `ip_rate_limits`. Every CAPTCHA verification inserts a row into `captcha_verifications`. There is **no cleanup mechanism** (no TTL, no cron job, no `pg_cron` — and `pg_cron` is not installed on the live DB).

**Mitigation:** Add a periodic cleanup. Options:
- `pg_cron` (needs to be installed as a Supabase extension first)
- A Supabase scheduled Edge Function that deletes rows older than 1 hour
- A manual `DELETE FROM ip_rate_limits WHERE attempted_at < now() - interval '1 hour'` run periodically

### 🟡 MEDIUM — `can_create_anon_session()` RPC adds latency

Every page load without an existing session now makes an extra RPC call before `signInAnonymously()`. This adds one round-trip (~100-300ms) to the initial load time.

**Mitigation:** The call is in a `Promise.race` with an 8-second timeout, so it can't hang the app. If latency is a concern, the rate limit check could be moved to a Supabase auth hook instead.

### 🟢 LOW — CAPTCHA appears on every fresh page load without session

When `VITE_TURNSTILE_SITE_KEY` is set, users without an existing session see the CAPTCHA widget on every page load. Refreshing the page shows it again.

**Mitigation:** Turnstile's "managed" challenge mode is invisible to most users (only shows for suspicious traffic). Consider using `appearance: execute` mode for a fully invisible flow.

### 🟢 LOW — CodeQL workflow assumes repo stays public

The CodeQL workflow now uploads SARIF directly (no `continue-on-error`). If the repo is made **private again**, the upload step will fail (code scanning requires GHAS for private repos) and the CodeQL check will fail.

**Mitigation:** If the repo goes back to private, re-add `continue-on-error: true` to the analyze step or restore the split analyze/upload pattern.

### 🟢 LOW — Signature verification indicators may confuse users

Messages without a signature (sent before the migration, or by users without a signing key) show no indicator. Messages with a valid signature show ✓. Messages with an invalid signature show ⚠. There is no tooltip or explanation for what these mean.

**Mitigation:** Add a legend or tooltip explaining the indicators.

---

## 4. What You Need to Do

Ordered by priority.

### Before deploying the code

1. **Apply both migrations to the live Supabase DB** (in order):
   - `20270107000000_batch9_message_signing.sql`
   - `20270108000000_batch9_ip_rate_limits.sql`

   You can apply them via the Supabase SQL Editor or `supabase db push`.

2. **Test `get_client_ip()` on the live DB:**
   ```sql
   SELECT public.get_client_ip();
   ```
   It should return an `inet` value (your IP) or NULL, not an error.

3. **Deploy the `verify-captcha` Edge Function** (only if you want CAPTCHA):
   ```bash
   supabase functions deploy verify-captcha --no-verify-jwt
   ```
   Then set these secrets on the Edge Function:
   - `TURNSTILE_SECRET_KEY` — your Cloudflare Turnstile secret key
   - `SUPABASE_URL` — your Supabase project URL
   - `SUPABASE_SERVICE_ROLE_KEY` — your service role key

### After deploying the code

4. **Set Vercel environment variables** (only if you want CAPTCHA):
   - `VITE_TURNSTILE_SITE_KEY` — your Cloudflare Turnstile site key (public, safe for browser)
   - `VITE_CAPTCHA_VERIFY_URL` — URL of the deployed Edge Function (e.g. `https://<project>.functions.supabase.co/verify-captcha`)

   If these are not set, CAPTCHA is **disabled** (fail-open). The app works without them.

5. **Get a Cloudflare Turnstile site key + secret key** (only if you want CAPTCHA):
   - Go to https://dash.cloudflare.com → Turnstile
   - Add a site, get the site key (public) and secret key (server-side)
   - Put the site key in `VITE_TURNSTILE_SITE_KEY` (Vercel env)
   - Put the secret key in `TURNSTILE_SECRET_KEY` (Edge Function secret)

### Optional maintenance

6. **Set up periodic cleanup for `ip_rate_limits` and `captcha_verifications`:**
   ```sql
   -- Run hourly via pg_cron or a scheduled function:
   DELETE FROM ip_rate_limits WHERE attempted_at < now() - interval '1 hour';
   DELETE FROM captcha_verifications WHERE verified_at < now() - interval '1 hour';
   ```

---

## 5. What Needs Your Consent or Opinion

These are decisions I made that you may want to revisit.

### Decision 1: CAPTCHA approach — custom Edge Function vs Supabase built-in

I implemented CAPTCHA as a custom Edge Function + client-side Turnstile widget. **Supabase Auth also has built-in CAPTCHA support** (Turnstile or hCaptcha) configurable in the Dashboard under Auth → Settings → Captcha. The built-in approach is simpler (no Edge Function, no extra table) but less flexible (applies to all auth flows, not just anonymous).

**My choice:** Custom Edge Function, because it only gates anonymous sign-in (not room joins or other auth), and the `captcha_verifications` table prevents token replay.

**Your call:** If you prefer simplicity, enable Supabase's built-in CAPTCHA instead and I'll remove the Edge Function + `captcha_verifications` table.

### Decision 2: CAPTCHA fail-open in development

When `VITE_TURNSTILE_SITE_KEY` is not set, CAPTCHA is **completely disabled** — no widget, no verification, no rate limit beyond `can_create_anon_session()`. This means a misconfigured production deployment (missing env var) silently disables CAPTCHA.

**My choice:** Fail-open, because the app must work in development without CAPTCHA keys.

**Your call:** If you want fail-closed (crash if CAPTCHA is expected but not configured), I'll add a build-time check.

### Decision 3: IP rate limit thresholds

I chose:
- `join_room`: 15 attempts per 10 minutes per IP
- `anon_session`: 5 sessions per 15 minutes per IP

**My choice:** Conservative enough to slow brute-force, lenient enough for NAT/shared IPs (office, school, family).

**Your call:** If you have users behind a single corporate IP, 5 anon sessions / 15 min may be too low. Adjust the numbers in `can_create_anon_session()` and the `join_room` function.

### Decision 4: IP bans are permanent (no expiry)

`room_ip_bans` has no expiry column — once an IP is banned, it stays banned until an admin manually lifts it via `unban_room_ip()`. This matches the existing `room_bans` behavior (user_id bans are also permanent).

**Your choice:** If you want IP bans to expire automatically (e.g., after 7 days), I'll add an `expires_at` column and a check in `join_room`.

### Decision 5: Signature indicators have no user explanation

The ✓ and ⚠ icons next to sender names have `title` attributes but no visible legend or help text. Users may not understand what they mean.

**Your call:** Should I add a help tooltip, a legend in the room settings, or a one-time banner explaining the indicators?

### Decision 6: CodeQL workflow removed `continue-on-error`

The previous workflow used `continue-on-error: true` on the SARIF upload so that the CodeQL check passes even if code scanning isn't enabled. The new workflow uploads directly and **fails if the upload fails**. This works now (public repo) but will break if the repo goes private again.

**Your call:** Should I keep the safer `continue-on-error` pattern, or is the direct upload fine since you've made the repo public?

### Decision 7: `join_room` IP rate limit fails open when IP is NULL

If `get_client_ip()` returns NULL (e.g., X-Forwarded-For header missing), the IP rate limit is **skipped** — the join proceeds without IP-based limiting. Only the per-user (UUID) rate limit applies.

**My choice:** Fail-open, because some proxies strip X-Forwarded-For and blocking all of them would block legitimate users.

**Your call:** If you want fail-closed (block joins when IP can't be determined), I'll change the `IF v_ip IS NOT NULL` check.

---

## 6. What Did NOT Change

- **Room encryption** — AES-GCM encrypt/decrypt logic in `roomCrypto.ts` is unchanged. Only the key storage mechanism changed.
- **Message content** — Existing messages are not re-encrypted. Old messages without `sender_signature` simply show no verification indicator.
- **TOTP / POLARIS** — No changes to TOTP digit counts, POLARIS dashboard, or recovery phrase logic.
- **Existing migrations on live DB** — The 10 previously applied migrations are untouched. The two new batch9 migrations are additive (new columns, new tables, function replacements).
- **Test infrastructure** — `testDbHelper.mjs` still loads only the baseline migration. The baseline includes all Batch 9 changes, so tests exercise the new code paths.
- **RLS policies** — No existing RLS policies were changed. New policies added: `ipbans_select_admin` (room IP bans, admin-only SELECT).

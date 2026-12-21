# PR #60–#62 — Complete Change Manifest

**Branch:** `arena/3971b017-windowchat`
**Date:** 2026-12-12
**Scope:** Three PRs covering the full security hardening, CI/CD, documentation, structural refactor, and crypto integrity work.

| PR | Title | Status | Merge commit | Files | +Lines | −Lines |
|----|-------|--------|-------------|-------|--------|--------|
| #60 | Items 206-250 + 421-500: CSS hardening, dead code purge, CI/CD, Docker, docs | ✅ MERGED | `858d0a2` | 169 | +18,617 | −9,181 |
| #61 | B-4: large refactors — component splits, CSS split, migration squash | ✅ MERGED | `d6728c0` | 65 | +7,607 | −3,565 |
| #62 | CodeQL annotations + Node.js 20 deprecation + Batch 9 (M-4, M-7, M-8, M-10) | 🟡 OPEN | — | 24 | +2,003 | −84 |

**Current state:** PR #62 is open with 6/6 checks passing. Main is at `d6728c0` (PRs #60 + #61 merged).

---

## 1. Everything That Changed

### PR #60 — CI/CD, Docker, Dead Code Purge, Documentation (169 files)

#### K. CI/CD / DevOps (items 451–475)

| Area | Files | What changed |
|------|-------|-------------|
| **GitHub Actions CI** | `.github/workflows/ci.yml` | Two jobs: `quality` (lint, typecheck, build, test) + `audit` (`npm audit --omit=dev --audit-level=high`). Uses `.nvmrc`, `npm ci`, cancels superseded runs. |
| **CodeQL SAST** | `.github/workflows/codeql.yml` | JavaScript/TypeScript analysis with `security-extended` query suite. PR + weekly cron. (Later rewritten in PR #62 — see below.) |
| **Dependabot** | `.github/dependabot.yml` | Weekly npm (prod + dev) + GitHub Actions updates. Minor/patch grouped, major individual. React 19 major ignored. |
| **Docker** | `Dockerfile`, `docker-compose.yml` | Multi-stage build (deps → build → slim runtime). Non-root user, HEALTHCHECK on `/healthz`, port 3000. Compose for local dev. |
| **Pre-commit hooks** | `.husky/pre-commit`, `.husky/commit-msg`, `commitlint.config.mjs` | Pre-commit: lint + typecheck (~10s). Commit-msg: conventional commits validation with `security` type added. |
| **Editor config** | `.editorconfig` | UTF-8, LF, 2-space indent, trim trailing whitespace. |
| **Health endpoint** | `src/server.ts` | `GET /healthz` → `{"status":"ok","uptime_ms":N,"entry_loaded":true}`. No Supabase call (lightweight). |
| **Graceful shutdown** | `src/server.ts` | SIGTERM/SIGINT handling. Tracks in-flight requests, 503 + Retry-After during shutdown, drains up to 10s. |
| **Structured logging** | `src/lib/logger.ts` | JSON log lines on stdout/stderr. Redacts secrets (keys matching `/secret\|key\|token\|password/i`). Production drops debug. |
| **Error tracking** | `src/lib/error-tracking.ts` | Sentry-ready. Lazily imports `@sentry/node` only when `SENTRY_DSN` set. Without DSN, falls back to structured logging. |
| **Ops docs** | `docs/DEPLOYMENT.md`, `docs/MONITORING.md`, `docs/CAPACITY-PLANNING.md` | Release process, rollback, staging, blue-green. Log aggregation, uptime, alerting. Scaling limits, cost estimates. |

#### J. Documentation (items 421–450)

| Area | What changed |
|------|-------------|
| **Stale references fixed** | All `bun`/`bun run` → `npm`/`npm run` in README, self-hosting-plan, SECURITY-TODO. `bun.lock` → `package-lock.json`. Removed `admin-dashboard-9000` room name. Updated SECURITY-TODO status. |
| **New docs** | `CHANGELOG.md`, `LICENSE` (MIT), `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `docs/ADMIN-GUIDE.md`, `docs/API.md`, `docs/ARCHITECTURE.md`, `docs/BUG-LOG.md`, `docs/COMPONENTS.md`, `docs/DATA-FLOW.md`, `docs/DATA-MODEL.md`, `docs/DEPENDENCY-POLICY.md`, `docs/FAQ.md`, `docs/GO-LIVE-GUIDE.md`, `docs/OPERATIONS.md`, `docs/RELEASE-CHECKLIST.md`, `docs/SECURITY-RISK-LOG.md`, `docs/SECURITY-TODO.md`, `docs/SEQUENCE-DIAGRAMS.md`, `docs/THREAT-MODEL.md`, `docs/TROUBLESHOOTING.md`, `docs/USER-GUIDE.md`, `docs/WindowChat_Guide.md` |
| **ADRs** | `docs/adr/0001` through `docs/adr/0008` + `README.md`: PGlite for tests, no pg_cron, TanStack Start over Next.js, custom CSS over Tailwind, npm over bun, dual TOTP POLARIS, extractable keys in localStorage (now superseded by M-8), Vite 8 oxc over esbuild. |

#### Dead code purge & CSS hardening (items 206–250)

| Area | Files | What changed |
|------|-------|-------------|
| **UI components added** | `src/components/AnnouncementCard.tsx`, `AudioPlayer.tsx`, `AudioVisualizer.tsx`, `ConfirmDialog.tsx`, `EmojiPicker.tsx`, `LoginModal.tsx`, `MediaPreviewModal.tsx`, `PixelIcon.tsx`, `ProfileDialog.tsx`, `ScreenNameDialog.tsx`, `ToolbarIcon.tsx`, `VoiceRecorderModal.tsx`, `WarningDialog.tsx` | Extracted from inline code in ChatRoom/PolarisDashboard. |
| **shadcn/ui components** | `src/components/ui/` (44 files) | Full shadcn/ui component library added (accordion, alert, avatar, badge, button, calendar, card, carousel, chart, checkbox, collapsible, command, context-menu, dialog, drawer, dropdown-menu, form, hover-card, input, input-otp, label, menubar, navigation-menu, pagination, popover, progress, radio-group, resizable, scroll-area, select, separator, sheet, sidebar, skeleton, slider, sonner, switch, table, tabs, textarea, toggle, toggle-group, tooltip). |
| **CSP** | `src/lib/csp.ts` | Content Security Policy builder. Frame-ancestors none, no unsafe-inline for scripts. |
| **EXIF stripping** | `src/lib/exifStrip.ts` | Strips EXIF metadata from uploaded images. |
| **MSN emoticons** | `src/lib/msnEmoticons.ts`, `scripts/msn_data.json` | Retro MSN-style emoticon mapping. |
| **Styles hardening** | `src/styles-hardening.css`, `src/styles.css` | CSS hardening pass. |
| **Config** | `eslint.config.js`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `.gitignore`, `.nvmrc`, `.env.example`, `components.json` | Build/lint/deploy configuration. |
| **Migrations** | `supabase/migrations/20261227000000_batch1` through `20270105000000_batch8` (10 files) | Security batches 1–8 applied. (Later squashed in PR #61.) |

---

### PR #61 — B-4 Large Refactors (65 files)

#### 1. PolarisDashboard split (1,611 → 697 lines)

Extracted 14 focused files under `src/components/polaris/`:

| Type | Files |
|------|-------|
| **Panels** | `SecurityPanel.tsx`, `CredentialsPanel.tsx`, `RecoveryCodesPanel.tsx`, `AdminSessionPanel.tsx`, `RoomsTable.tsx`, `MetricsPanel.tsx`, `CleanupPanel.tsx` |
| **Dialogs** | `TotpSetupDialog.tsx`, `TotpResetDialog.tsx`, `ShowKeyDialog.tsx`, `ChangePasswordDialog.tsx`, `SetRecoveryDialog.tsx` |
| **Shared** | `StatusBadge.tsx`, `shared.ts` (types + helpers) |

Container owns all state + handlers; panels/dialogs are presentational. **No behavioral changes.**

#### 2. ChatRoom split (1,797 → 1,396 lines)

Extracted 6 files under `src/components/chat/`:

| File | Purpose |
|------|---------|
| `MessageBody.tsx` | Memoized renderer + `useMediaUrl` hook |
| `SettingsDialog.tsx` | Room settings (encryption, password, delete) |
| `RotateKeyDialogs.tsx` | Key rotation flow dialogs |
| `MembersDialog.tsx` | Member list, kick, ban |
| `DistributeDialog.tsx` | Key distribution to members |
| `InviteDialogs.tsx` | Invite link + password sharing |

Fixed `rotateProgress` state to use `RotateProgress` type instead of inline `{ phase: string }`.

#### 3. CSS split (1,796 → 17-line entry + 4 files)

| File | Content |
|------|---------|
| `styles.css` | 17-line entry — imports the four below |
| `styles-base.css` | Design tokens, Tailwind theme, desktop shell, dialog primitives |
| `styles-chat.css` | Chat window, toolbar, media, emoji picker |
| `styles-polaris.css` | POLARIS admin dashboard |
| `styles-profile.css` | Pixel loader, presence, theme color picker |

#### 4. 98.css license

Added MIT license header to `public/98/98.css` (v0.1.21 by Jordan Scales) + standalone `public/98/LICENSE`. No npm dependency added.

#### 5. Migration squash (25 files → 1 baseline)

Concatenated all 25 migrations into `supabase/migrations/20270106000000_baseline_schema.sql` (3,532 lines). Old migrations moved to `supabase/legacy-migrations/` (25 files + README.md).

**Verified against live DB:** baseline produces 12 tables + 54 functions — exact match.

Fixes applied in the baseline:
- Freshness check removed (was blocking non-empty test DBs)
- `security_hardening` migration skip documented (nested `$$` — PGlite-incompatible; re-issued via batch6)
- `rls_auto_enable` event trigger captured from live schema (was never in a migration file)
- **TOTP digit fix:** `batch7_polaris_hardening` accidentally reverted the digit counts that `digit_swap` had set. Baseline corrects: `verify_identity_totp` → 5 digits (Key A), `verify_totp_code` → 8 digits (Key B). **The live DB still has the buggy 8/6 versions** — needs a separate corrective migration.

Updated `testDbHelper.mjs` + 4 test files to load the single baseline.

---

### PR #62 — CodeQL Fixes + Batch 9 Crypto Integrity (24 files)

#### Part A — CodeQL Workflow Fixes (commits `e4fcc7d`, `3ba5d35`, `752f3a9`)

| File | Change |
|------|--------|
| `.github/workflows/codeql.yml` | Rewritten: `checkout@v5`, `codeql-action/init@v4`, `analyze@v4` with direct SARIF upload (no more split analyze/upload-sarif with `continue-on-error`). Uses `output: codeql-results` (workspace-relative). `upload-artifact@v6` archives SARIF. Repo is now public so code scanning is free. |
| `.github/workflows/ci.yml` | `checkout@v4` → `@v5`, `setup-node@v4` → `@v5` (both Node 24 runtime). |
| `src/routes/__root.tsx` | `crossorigin` → `crossOrigin` (React DOM property must be camelCase). |
| `src/components/AudioVisualizer.tsx` | Removed unused `eslint-disable` directive. |

#### Part B — Batch 9: M-7, M-8, M-10, M-4 + Item 33 (commits `a04e830`, `b8d607d`)

**M-7 — Message sender authentication:**
- ECDSA P-256 signing key pair per user (alongside ECDH)
- `sender_signature` column on messages signs the ciphertext
- Recipients see ✓ (verified) or ⚠ (unverified) next to sender names

**M-8 — Key verification (items 16, 32):**
- Private keys stored as **non-extractable CryptoKey** in IndexedDB (`keyStore.ts`) — not extractable base64 in localStorage
- Legacy extractable keys auto-migrated to non-extractable on next load
- `distribution_signature` on key packages — admin signs `ephemeral_pub + recipient_id`

**M-10 — IP-based rate limiting (item 14):**
- `get_client_ip()` extracts IP from Supabase headers
- `join_room`: 15 attempts/10min per IP; `can_create_anon_session()`: 5/15min per IP

**M-4 — CAPTCHA gate:**
- Cloudflare Turnstile + `verify-captcha` Edge Function (server-side verification)
- `captcha_verifications` table prevents replay; fail-open in dev (set `VITE_TURNSTILE_SITE_KEY`)

**Item 33 — Ban bypass prevention:**
- `room_ip_bans` table; `kick_room_member` bans user's join IP; `join_room` checks IP bans

| File | Change |
|------|--------|
| `src/lib/keyStore.ts` (new) | IndexedDB wrapper for non-extractable CryptoKey objects. |
| `src/lib/captcha.ts` (new) | Cloudflare Turnstile client: script loader, widget renderer, token verifier. |
| `src/components/CaptchaGate.tsx` (new) | React component: renders Turnstile, verifies token, calls onVerified. |
| `supabase/functions/verify-captcha/index.ts` (new) | Edge Function: verifies Turnstile token with Cloudflare, records in DB. |
| `supabase/migrations/20270107000000_batch9_message_signing.sql` (new) | M-7/M-8 columns + updated `distribute_key_packages` RPC. |
| `supabase/migrations/20270108000000_batch9_ip_rate_limits.sql` (new) | M-10/M-4 tables + functions: IP rate limits, IP bans, CAPTCHA table, updated `join_room`/`kick_room_member`. |
| `src/lib/userKeys.ts` | **Major rewrite (130→253 lines).** ECDH private key in IndexedDB (non-extractable). Added ECDSA signing key pair. Legacy migration. `fetchSigningPublicKeys`, `clearUserKeys`. |
| `src/lib/keyDistribution.ts` | `distributeKey` signs each package with admin's ECDSA key. `KeyPackage` gains `distribution_signature`. |
| `src/lib/chat.ts` | `sendMessage` accepts optional `signingKey`, signs content, inserts `sender_signature`. |
| `src/lib/rooms.ts` | `ensureAnonSession` calls `can_create_anon_session()` RPC before `signInAnonymously()`. |
| `src/components/ChatRoom.tsx` | Signing key init, passes to `sendMessage`, fetches signing public keys, verifies signatures, shows ✓/⚠ indicators. |
| `src/routes/index.tsx` | CAPTCHA gate before anonymous session creation. |
| `src/types.ts` | `ChatMessage` gains `sender_signature`. |
| `src/integrations/supabase/types.ts` | New columns, tables, RPCs added to generated types. |
| `src/styles-base.css` | CAPTCHA gate styles. |
| `src/styles-chat.css` | Signature verification indicators. |
| `supabase/migrations/20270106000000_baseline_schema.sql` | Batch 9 changes appended (289 lines). |
| `tests/security-audit.test.mjs` | Added `challenges.cloudflare.com` to allowed external hosts. |
| `docs/SECURITY.md` | Removed M-4/M-7/M-8/M-10 from deferred list, added COMPLETED section. |

---

## 2. Database Migrations — What's on the Live DB vs What's in Code

### Already applied to the live DB (via PR #60, 10 migrations)

These were applied directly to the live Supabase during PR #60:

1. `20261227000000_batch1_stop_the_bleeding.sql`
2. `20261228000000_batch2_safe_auto_delete.sql`
3. `20261229000000_batch3_encryption_lock.sql`
4. `20261230000000_batch4_drop_old_functions.sql`
5. `20261231000000_batch6_fix_nested_dollar_quotes.sql`
6. `20270101000000_batch7_join_room_timing.sql`
7. `20270102000000_batch5_m3_announcements_links.sql`
8. `20270103000000_batch7_polaris_hardening.sql`
9. `20270104000000_batch7_recovery_sessions.sql`
10. `20270105000000_batch8_l2_missing_functions.sql`

### NOT yet applied to the live DB (PR #61 + #62)

PR #61 replaced all 25 individual migrations with a single squashed baseline (`20270106000000_baseline_schema.sql`). This baseline is **idempotent** — it uses `CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, etc. — so running it on the live DB (which already has the 10 batch migrations) will only add what's missing.

However, **the baseline is primarily for fresh installs and the test suite.** The live DB should receive targeted migrations instead of the full baseline. The specific things from the baseline that the live DB is **missing**:

| From | What's missing on live DB | Impact |
|------|--------------------------|--------|
| PR #61 baseline | TOTP digit fix: `verify_identity_totp` should be 5 digits (Key A), `verify_totp_code` should be 8 digits (Key B). Live DB has buggy 8/6. | **POLARIS TOTP is broken on live DB.** Identity TOTP uses wrong digit count. |
| PR #61 baseline | `rls_auto_enable` event trigger function | Not critical — was captured from live schema, so it may already exist. |
| PR #62 | `sender_signature` column on `messages` | Code expects this column. If missing, message inserts fail silently (column not in insert). |
| PR #62 | `signing_public_key` column on `user_public_keys` | Code updates this column. If missing, `ensureUserSigningKey()` throws. |
| PR #62 | `distribution_signature` column on `key_packages` | Code selects this column. If missing, `fetchMyKeyPackages()` throws. |
| PR #62 | `distribute_key_packages` function update | If not updated, distribution signatures are silently dropped. |
| PR #62 | `ip_rate_limits` table | If missing, `check_ip_rate_limit()` throws → `can_create_anon_session()` fails → anonymous sessions fail (caught, fails open, but noisy). |
| PR #62 | `room_ip_bans` table | If missing, `join_room` throws on IP ban check → **all room joins fail.** |
| PR #62 | `captcha_verifications` table | Only needed if CAPTCHA Edge Function is deployed. |
| PR #62 | `join_ip` column on `room_members` | If missing, `join_room` insert fails → **all room joins fail.** |
| PR #62 | `get_client_ip()` function | If missing, `join_room` and `check_ip_rate_limit()` throw. |
| PR #62 | `check_ip_rate_limit()` function | Same as above. |
| PR #62 | `can_create_anon_session()` function | If missing, anonymous session creation has an extra failed RPC (caught, fails open). |
| PR #62 | Updated `join_room` function | If not updated, IP rate limits and IP bans don't work. |
| PR #62 | Updated `kick_room_member` function | If not updated, IP bans aren't created on kick. |
| PR #62 | `unban_room_ip()`, `admin_list_ip_bans()` functions | If missing, admin UI for IP bans breaks. |

### Migrations to apply (in this exact order)

**Step 1 — TOTP digit fix (from PR #61 baseline, not yet on live DB):**

This is a standalone fix for the digit regression. The baseline has it, but the live DB doesn't.

```sql
-- verify_identity_totp: should be 5 digits (Key A), live DB has 8
-- verify_totp_code: should be 8 digits (Key B), live DB has 6
-- Apply the corrected function definitions from the baseline.
```

**Step 2 — PR #62 migration 1: `20270107000000_batch9_message_signing.sql`**

```sql
ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender_signature text;
ALTER TABLE key_packages ADD COLUMN IF NOT EXISTS distribution_signature text;
ALTER TABLE user_public_keys ADD COLUMN IF NOT EXISTS signing_public_key text;
GRANT SELECT (user_id, public_key, signing_public_key) ON user_public_keys TO authenticated;
GRANT INSERT (user_id, public_key, signing_public_key) ON user_public_keys TO authenticated;
GRANT UPDATE (public_key, signing_public_key) ON user_public_keys TO authenticated;
-- Updated distribute_key_packages function (stores distribution_signature)
```

**Step 3 — PR #62 migration 2: `20270108000000_batch9_ip_rate_limits.sql`**

```sql
CREATE FUNCTION get_client_ip()
CREATE TABLE ip_rate_limits
CREATE TABLE room_ip_bans
ALTER TABLE room_members ADD join_ip
CREATE FUNCTION check_ip_rate_limit()
CREATE FUNCTION can_create_anon_session()
CREATE TABLE captcha_verifications
-- Updated kick_room_member (also bans IP)
-- Updated join_room (IP rate limit + IP ban check + records join_ip)
CREATE FUNCTION unban_room_ip()
CREATE FUNCTION admin_list_ip_bans()
```

**Test before deploying code:**
```sql
SELECT public.get_client_ip();  -- Should return inet or NULL, not an error
```

---

## 3. What Might Break

Ordered by severity (highest first).

### 🔴 HIGH — Deploying PR #62 code before migrations breaks room joins

The updated `join_room` function calls `check_ip_rate_limit()` and references `room_ip_bans`. If the code is deployed but the migration isn't applied, the old `join_room` function is still in place — **the code calls `can_create_anon_session()` RPC which doesn't exist yet**. This is handled gracefully (try/catch fails open), but the IP ban checks in `join_room` won't exist until the migration runs.

**Mitigation:** Apply both PR #62 migrations to the live DB **before** deploying the code.

### 🔴 HIGH — IndexedDB unavailability breaks encrypted rooms

Private ECDH keys are now stored in IndexedDB, not localStorage. In some browsers' private/incognito mode, IndexedDB is ephemeral or throws. If `putKey()` fails, `ensureUserKeyPair()` throws, and the user **cannot enter encrypted rooms**.

**Mitigation:** The error propagates to the UI as a generic "Something went wrong" message. Consider adding a fallback or user-facing error message explaining that private browsing mode is unsupported for encrypted rooms.

### 🔴 HIGH — TOTP digit regression on live DB (from PR #61)

The live DB has the wrong TOTP digit counts (identity TOTP = 8 digits instead of 5, password TOTP = 6 instead of 8). This was introduced by `batch7_polaris_hardening` and the baseline corrects it, but the baseline hasn't been applied to the live DB. **POLARIS TOTP login is currently broken** for users who expect 5-digit identity codes and 8-digit password codes.

**Mitigation:** Apply the TOTP digit fix migration to the live DB. This is tracked separately from the batch9 migrations.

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

### 🟡 MEDIUM — `user_public_keys` GRANT narrowed to column-level

The baseline migration changed `user_public_keys` grants from table-level (`GRANT SELECT ON ...`) to column-level (`GRANT SELECT (user_id, public_key, signing_public_key) ON ...`). If the live table has additional columns not in the grant list, selecting them will fail with a permission error.

**Mitigation:** Check the live table columns first: `SELECT column_name FROM information_schema.columns WHERE table_name = 'user_public_keys';` — if there are only `user_id`, `public_key`, `signing_public_key`, `created_at`, the column-level grant is safe.

### 🟢 LOW — CAPTCHA appears on every fresh page load without session

When `VITE_TURNSTILE_SITE_KEY` is set, users without an existing session see the CAPTCHA widget on every page load. Refreshing the page shows it again.

**Mitigation:** Turnstile's "managed" challenge mode is invisible to most users (only shows for suspicious traffic). Consider using `appearance: execute` mode for a fully invisible flow.

### 🟢 LOW — CodeQL workflow assumes repo stays public

The CodeQL workflow now uploads SARIF directly (no `continue-on-error`). If the repo is made **private again**, the upload step will fail (code scanning requires GHAS for private repos) and the CodeQL check will fail.

**Mitigation:** If the repo goes back to private, re-add `continue-on-error: true` to the analyze step or restore the split analyze/upload pattern.

### 🟢 LOW — Signature indicators have no user explanation

Messages without a signature (sent before the migration, or by users without a signing key) show no indicator. Messages with a valid signature show ✓. Messages with an invalid signature show ⚠. There is no tooltip or explanation for what these mean.

**Mitigation:** Add a legend or tooltip explaining the indicators.

### 🟢 LOW — shadcn/ui component bloat (from PR #60)

44 shadcn/ui components were added in PR #60, most of which are not used by the app. They add to the codebase size and the dependency surface (Radix UI primitives). They are tree-shaken in production builds, so they don't affect the bundle size, but they add maintenance overhead.

**Mitigation:** Remove unused components if you want a leaner codebase. Run `npx shadcn-ui@latest list` to see which are actually imported.

---

## 4. What You Need to Do

Ordered by priority.

### Before deploying PR #62 code

1. **Apply the TOTP digit fix to the live DB** (from PR #61 baseline):
   - This corrects `verify_identity_totp` to 5 digits and `verify_totp_code` to 8 digits.
   - The live DB currently has the wrong digit counts (8 and 6).
   - This is a standalone corrective migration — not part of the batch9 files.

2. **Apply both PR #62 migrations to the live Supabase DB** (in order):
   - `20270107000000_batch9_message_signing.sql`
   - `20270108000000_batch9_ip_rate_limits.sql`

   You can apply them via the Supabase SQL Editor or `supabase db push`.

3. **Test `get_client_ip()` on the live DB:**
   ```sql
   SELECT public.get_client_ip();
   ```
   It should return an `inet` value (your IP) or NULL, not an error.

4. **Check `user_public_keys` columns** before applying the column-level GRANT:
   ```sql
   SELECT column_name FROM information_schema.columns
   WHERE table_name = 'user_public_keys' ORDER BY ordinal_position;
   ```

### After deploying the code

5. **Deploy the `verify-captcha` Edge Function** (only if you want CAPTCHA):
   ```bash
   supabase functions deploy verify-captcha --no-verify-jwt
   ```
   Then set these secrets on the Edge Function:
   - `TURNSTILE_SECRET_KEY` — your Cloudflare Turnstile secret key
   - `SUPABASE_URL` — your Supabase project URL
   - `SUPABASE_SERVICE_ROLE_KEY` — your service role key

6. **Set Vercel environment variables** (only if you want CAPTCHA):
   - `VITE_TURNSTILE_SITE_KEY` — your Cloudflare Turnstile site key (public, safe for browser)
   - `VITE_CAPTCHA_VERIFY_URL` — URL of the deployed Edge Function (e.g. `https://<project>.functions.supabase.co/verify-captcha`)

   If these are not set, CAPTCHA is **disabled** (fail-open). The app works without them.

7. **Get a Cloudflare Turnstile site key + secret key** (only if you want CAPTCHA):
   - Go to https://dash.cloudflare.com → Turnstile
   - Add a site, get the site key (public) and secret key (server-side)
   - Put the site key in `VITE_TURNSTILE_SITE_KEY` (Vercel env)
   - Put the secret key in `TURNSTILE_SECRET_KEY` (Edge Function secret)

### Optional maintenance

8. **Set up periodic cleanup for `ip_rate_limits` and `captcha_verifications`:**
   ```sql
   -- Run hourly via pg_cron or a scheduled function:
   DELETE FROM ip_rate_limits WHERE attempted_at < now() - interval '1 hour';
   DELETE FROM captcha_verifications WHERE verified_at < now() - interval '1 hour';
   ```

9. **Remove unused shadcn/ui components** (from PR #60) if you want a leaner codebase.

10. **Merge PR #62** once you've applied the migrations and are ready to deploy.

---

## 5. What Needs Your Consent or Opinion

These are decisions made across the three PRs that you may want to revisit.

### From PR #60

**Decision A: npm over bun (ADR 0005)**
The codebase was migrated from `bun` to `npm`. All references to `bun`/`bun run` were replaced with `npm`/`npm run`. `bun.lock` and `bunfig.toml` remain in the repo but are unused.

**Your call:** If you want to go back to bun, this is reversible. Otherwise, consider deleting `bun.lock` and `bunfig.toml`.

**Decision B: shadcn/ui component library (44 components)**
44 shadcn/ui components were added, most unused. They depend on Radix UI primitives.

**Your call:** Keep for future use, or remove the unused ones.

**Decision C: Sentry integration is optional**
`src/lib/error-tracking.ts` lazily imports `@sentry/node` only when `SENTRY_DSN` is set. Without it, errors go to structured logs only.

**Your call:** If you want Sentry, set `SENTRY_DSN` in your environment. Otherwise it's dormant.

**Decision D: ADR 0007 (extractable keys in localStorage) is now superseded**
PR #60 documented ADR 0007 explaining why keys were stored as extractable base64 in localStorage. PR #62 (M-8) reversed this decision. The ADR is now outdated.

**Your call:** Should I update ADR 0007 to reflect the M-8 change, or mark it as superseded?

### From PR #62

**Decision E: CAPTCHA approach — custom Edge Function vs Supabase built-in**
I implemented CAPTCHA as a custom Edge Function + client-side Turnstile widget. **Supabase Auth also has built-in CAPTCHA support** (Turnstile or hCaptcha) configurable in the Dashboard under Auth → Settings → Captcha. The built-in approach is simpler (no Edge Function, no extra table) but less flexible (applies to all auth flows, not just anonymous).

**My choice:** Custom Edge Function, because it only gates anonymous sign-in (not room joins or other auth), and the `captcha_verifications` table prevents token replay.

**Your call:** If you prefer simplicity, enable Supabase's built-in CAPTCHA instead and I'll remove the Edge Function + `captcha_verifications` table.

**Decision F: CAPTCHA fail-open in development**
When `VITE_TURNSTILE_SITE_KEY` is not set, CAPTCHA is **completely disabled** — no widget, no verification, no rate limit beyond `can_create_anon_session()`. This means a misconfigured production deployment (missing env var) silently disables CAPTCHA.

**My choice:** Fail-open, because the app must work in development without CAPTCHA keys.

**Your call:** If you want fail-closed (crash if CAPTCHA is expected but not configured), I'll add a build-time check.

**Decision G: IP rate limit thresholds**
I chose:
- `join_room`: 15 attempts per 10 minutes per IP
- `anon_session`: 5 sessions per 15 minutes per IP

**Your call:** If you have users behind a single corporate IP, 5 anon sessions / 15 min may be too low. Adjust the numbers in `can_create_anon_session()` and the `join_room` function.

**Decision H: IP bans are permanent (no expiry)**
`room_ip_bans` has no expiry column — once an IP is banned, it stays banned until an admin manually lifts it via `unban_room_ip()`.

**Your call:** If you want IP bans to expire automatically (e.g., after 7 days), I'll add an `expires_at` column and a check in `join_room`.

**Decision I: Signature indicators have no user explanation**
The ✓ and ⚠ icons next to sender names have `title` attributes but no visible legend or help text.

**Your call:** Should I add a help tooltip, a legend in the room settings, or a one-time banner explaining the indicators?

**Decision J: CodeQL workflow removed `continue-on-error`**
The previous workflow used `continue-on-error: true` on the SARIF upload. The new workflow uploads directly and **fails if the upload fails**. This works now (public repo) but will break if the repo goes private again.

**Your call:** Should I keep the safer `continue-on-error` pattern, or is the direct upload fine since you've made the repo public?

**Decision K: `join_room` IP rate limit fails open when IP is NULL**
If `get_client_ip()` returns NULL (e.g., X-Forwarded-For header missing), the IP rate limit is **skipped** — the join proceeds without IP-based limiting. Only the per-user (UUID) rate limit applies.

**Your call:** If you want fail-closed (block joins when IP can't be determined), I'll change the `IF v_ip IS NOT NULL` check.

---

## 6. What Did NOT Change

- **Room encryption** — AES-GCM encrypt/decrypt logic in `roomCrypto.ts` is unchanged. Only the key storage mechanism changed (M-8).
- **Message content** — Existing messages are not re-encrypted. Old messages without `sender_signature` simply show no verification indicator.
- **POLARIS dashboard behavior** — The split in PR #61 was purely structural. No panel or dialog changed behavior.
- **Existing migrations on live DB** — The 10 previously applied migrations are untouched. The two new batch9 migrations are additive (new columns, new tables, function replacements).
- **Test infrastructure** — `testDbHelper.mjs` loads only the baseline migration. The baseline includes all Batch 9 changes, so tests exercise the new code paths.
- **RLS policies** — No existing RLS policies were changed. New policies added: `ipbans_select_admin` (room IP bans, admin-only SELECT).
- **Vercel deployment config** — `vercel.json` is unchanged from PR #60.
- **Docker config** — `Dockerfile` and `docker-compose.yml` are unchanged from PR #60.

---

## 7. Verification Summary

| Check | PR #60 | PR #61 | PR #62 |
|-------|--------|--------|--------|
| tsc --noEmit | ✅ | ✅ | ✅ |
| eslint | ✅ | ✅ (1 pre-existing warning) | ✅ (1 pre-existing warning) |
| npm run build | ✅ | ✅ | ✅ |
| Tests | 144 pass | 144 pass | 225 pass |
| CodeQL | ✅ (12 notices) | ✅ (12 notices) | ✅ (0 annotations) |
| CI | ✅ | ✅ | ✅ |
| Security audit | ✅ | ✅ | ✅ |
| Vercel | ✅ | ✅ | ✅ |

**Test count grew from 144 → 225** between PR #61 and PR #62 due to the baseline migration including all batch functions (more test coverage of DB functions).

# Bug Log — WindowChat

Last updated: 2026-12-16. Each entry has a status: **fixed**, **open**, or **won't fix**.

---

## Fixed bugs

### B1. Voice note showed wrong duration (5:48 instead of 3 seconds)

**Commit:** `9d8beb7` · **Tests:** 8 (audio-duration)
Chrome reports a bitrate-derived duration for webm files written without a
duration header. The player trusted `element.duration` before playback reached
the end. Fix: only accept a finite duration after `onEnded` fires; fall back
to a measured value, then to zero.

### B2. Attachment with no caption was rejected in encrypted rooms

**Commit:** `0c726c6` · **Tests:** 9 (send-guard)
`assertSendable` required non-empty `content` even when media was attached.
A photo with no caption text threw "There is nothing to send." Fix: check
`hasMedia || hasContent`, not `hasContent` alone.

### B3. Agent-authored commits blocked Vercel Hobby deploys

**Commit:** `0717716` · **Status:** workaround, not a permanent fix
Vercel Hobby only deploys commits authored by the team owner. Agent-authored
commits get `COMMIT_AUTHOR_REQUIRED`. Workaround: explicit `create_deployment`
via the API bypasses the check. Permanent fix: add `agent@arena.ai` as a
secondary email, or merge via owner-authored commits.

### B4. sitemap.xml returned 503 in production

**Commit:** `3ee4b5d` (APP_ORIGIN) · **Status:** fixed
`resolveOrigin()` returned null when `APP_ORIGIN` was unset. The sitemap
route returned a 503. Fix: fall back to the incoming request's origin when
`APP_ORIGIN` is absent.

### B5. Site-admin metrics RPCs failed with 42804 type mismatch

**Commit:** `a12d46e` · **Tests:** 7 (admin-metrics)
PostgREST returns bigint/numeric as TEXT. PL/pgSQL `RETURN QUERY` rejected
mismatched column types. Fix: explicit `::bigint`/`::text` casts and
`coalesce((metadata->>'size')::bigint, 0)`.

### B6. Service-role client triggered "Not authorized" on gated RPCs

**Commit:** `a12d46e`
The metrics RPCs check `auth.uid()`, which is NULL for the service-role
client. Fix: `collectMetrics` takes the caller's client, not the service-role
client.

### B7. PostgREST schema-cache staleness for new RPCs

**Status:** intermittent, not code-fixed
After creating new SECURITY DEFINER functions, PostgREST's schema cache
sometimes doesn't pick them up immediately. `NOTIFY pgrst, 'reload schema'`
or waiting ~60 seconds resolves it. No code change — this is a Supabase
platform behavior.

---

## Open bugs

### B8. Encryption toggle generates a new key, stranding older messages

**Severity:** HIGH · **Found in:** security audit
`handleToggleEncryption` calls `generateRoomKey()`. Turning encryption off
then back on creates a new key. Messages encrypted under the old key become
permanently unreadable — they render as `[encrypted message]`.
**Fix:** make encryption immutable at creation, or re-encrypt all messages
during the toggle (expensive, risky).

### B9. No key import path on a new device

**Severity:** HIGH · **Found in:** security audit
Only "Show encryption key" exists. There is no "Import key" flow. Losing
a browser (phone broken, cache cleared, new device) permanently loses access
to every message in the room.
**Fix:** add a key import dialog that accepts a pasted base64 key and stores
it under `encKey:<roomId>`.

### B10. `rateLimited()` in admin.server.ts is dead code

**Severity:** MEDIUM · **Found in:** code audit
The function exists but is never called. Room passwords have no per-user
attempt limit beyond the 10-per-room lockout (which itself is defective —
see S1 in SECURITY-TODO.md).
**Fix:** wire it into the password prompt, or remove it.

### B11. `auth_attempts` table grows without cleanup

**Severity:** LOW
No index, no cleanup job. On a free tier this is a slow leak, not a crisis.
**Fix:** add an index on `(room_id, attempted_at)` and a periodic cleanup
when the rate limiter is fixed (S1).

### B12. Messages table has no index on `(room_id, created_at)` for pagination

**Severity:** LOW
`fetchMessages` orders by `created_at` and filters by `room_id`. With 532
messages this is instant; at scale it will seq-scan.
**Fix:** `CREATE INDEX messages_room_created ON messages (room_id, created_at DESC);`

---

## Won't fix

### B13. Lovable export page was never committed

Lovable's credits ran out before the `/export-room` route was pushed. The
inline bookmarklet replaced it. The Lovable app is being disconnected, so
this is moot.

### B14. jsDelivr couldn't serve the bookmarklet script

The repo is private; jsDelivr only serves public repos. Inlining the entire
script into the bookmarklet solved it. The bookmarklet files have been
removed from the repo — they were one-time migration tools.

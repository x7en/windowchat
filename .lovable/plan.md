## Answers first

**Two rooms with the same name — can it happen?**
No. `create_room` turns the name into an id (`My Room` → `my-room`) and rejects the second person with "That room name is taken — try another". So ids are unique, and recovery is keyed on the **room id**, not the name — there is no ambiguity. (The duplicate-looking `test-alpha-*` rows in the database are from my automated tests, which appended random suffixes on purpose.)

**What the encryption key is for**
Exactly as you described. It's an AES-256 key generated in your browser when you create the room; it never touches the server. Text and attachments are encrypted with it before upload, so the database only stores ciphertext. You share it with the people you invite, they paste it on join, and it's saved in their browser only. Anyone with the room password but not the key can enter the room and see nothing but gibberish. Trade-off: lose the key on every device and that room's history is gone forever — no reset possible.

**Owner dashboard via special credentials on the same login window** — yes, that's what this plan does.

## Plan: owner dashboard behind a secret logon

Instead of a separate URL, the existing "Enter Network Password" window gains a third tab: **Administrator**. It asks for one owner passcode (a backend secret only you know). Entering the correct one opens the dashboard instead of a chat room. Wrong passcode gives the same generic error, and attempts are rate-limited.

- Passcode stored as a backend secret (`ADMIN_PASSCODE`), compared server-side with a timing-safe check — never in the app code or browser bundle.
- Success sets an encrypted, server-side session cookie, so you stay unlocked on that device until you click Log Off.
- A hidden `/admin` route also exists as a direct entry point, gated by the same session; `noindex`, excluded from the sitemap.

### What the dashboard shows (stats only)

- **Totals**: rooms, messages, members, anonymous accounts, storage used.
- **Room table**: name, id, created date, member count, message count, media size, last activity — sortable by newest and by last activity, so "has anyone used my site today" is a glance.
- Message contents stay unreadable — they're end-to-end encrypted; you see counts and timestamps only.

### Manual cleanup tools (no auto-schedule, per your choice)

Each behind a Win98 confirm dialog:

1. Delete one room (media files → messages → memberships → room).
2. Clear one room's messages, keep the room.
3. Bulk purge by age — pick a cutoff, see the match count, confirm.
4. Purge orphans — rooms with zero messages, and anonymous accounts with no memberships (this is what stops the user count creeping up).
5. Full reset — double confirmation with a typed count.

Storage files are always removed before database rows, so nothing is orphaned against your quota.

## Technical details

- `src/lib/admin.functions.ts` — server functions: `unlockAdmin`, `getAdminStats`, `purgeRoom`, `purgeRoomMessages`, `purgeByAge`, `purgeOrphans`, `purgeAll`, `lockAdmin`. Every one re-checks the session cookie server-side before acting.
- Session via `useSession` from `@tanstack/react-start/server`; secrets `ADMIN_PASSCODE` (you pick the value, or I generate one and show it once) and a generated `SESSION_SECRET`.
- Handlers lazily load the service-role client, which bypasses per-room RLS — that's what lets you touch rooms you don't own. Loaded inside the handler so it never enters the browser bundle.
- Storage cleanup uses Storage API list+remove per room prefix; anonymous user deletion uses the Auth Admin API and only for users with no remaining memberships.
- New `src/routes/admin.tsx` plus an Administrator tab in `LoginModal.tsx`; dashboard reuses existing 98.css window/table styling and `ConfirmDialog`. Chat UI and styling otherwise untouched.

## One thing I need from you

Tell me the owner passcode you want, or say "generate one" and I'll mint a strong one and show it to you once.

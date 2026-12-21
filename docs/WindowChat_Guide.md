# WindowChat: architecture, encryption and hosting

WindowChat runs in three places. **TanStack Start** serves the application and runs admin actions. **Supabase** provides sign-in, database access, live events and file storage. **The browser** runs the chat interface and holds the keys to encrypted rooms. Moving the website does not automatically move the data or give a new domain access to those keys.

This guide describes the current checkout: a fresh-install baseline,
[`supabase/legacy-migrations/20261212000000_windowchat.sql`](../supabase/legacy-migrations/20261212000000_windowchat.sql),
applied once to an empty Supabase project. The original 13 migrations are kept unchanged
in [`supabase/legacy-migrations`](../supabase/legacy-migrations) for reference only and are
**not** applied. The [operations guide](OPERATIONS.md) covers setup, verification
and operations.

## Where requests go

```text
Browser: React 19, TanStack Router, 98.css, Web Crypto
  ├── Page requests + admin actions ──► TanStack Start server
  │                                       └──► Supabase APIs
  └── Normal chat traffic ─────────────► Supabase APIs
                                          ├── Auth: anonymous users
                                          ├── Data API: PostgreSQL tables, views and functions
                                          ├── Realtime: message inserts, presence and typing
                                          └── Storage: chat-media objects
```

Chat messages go directly to Supabase. Hosting just the browser assets would leave them pointed at the API configured at build time and would not run the TanStack server functions. PostgreSQL row-level security applies to table access; test Auth, file access, presence and broadcast separately.

1. **Open the app.** [The home route](../src/routes/index.tsx#L49) calls [ensureAnonSession](../src/lib/rooms.ts#L4). Supabase resumes a browser session or assigns a new anonymous identity. A remembered room is reopened only if that session is still a member of it ([isRoomMember](../src/lib/rooms.ts#L116)); otherwise the stored room ID is dropped. The profile, displayed name and last room are not login credentials. Closing a room clears the remembered room, not the Supabase identity.
2. **Create or join.** [LoginModal](../src/components/LoginModal.tsx#L88) calls SQL functions through [rooms.ts](../src/lib/rooms.ts#L13). `create_room` normalizes the room name into a unique ID and hashes the optional password and required recovery phrase. `join_room` records membership; `reclaim_admin` changes ownership. Neither operation supplies the encryption key.
3. **Chat.** [chat.ts](../src/lib/chat.ts#L45) loads 100 messages at a time and inserts new rows. [ChatRoom](../src/components/ChatRoom.tsx#L416) subscribes to inserts filtered by room on `room-${roomId}`. [Presence and typing](../src/components/ChatRoom.tsx#L325) share `presence-${roomId}`. The [receipt timer](../src/components/ChatRoom.tsx#L368) updates and polls `last_read_at` every five seconds while mounted, not just on focus.
4. **Share media.** The browser uploads the file to `chat-media`, then writes its path and metadata to a message. The [media resolver](../src/lib/chat.ts#L101) normally downloads encrypted bytes directly and decrypts them locally. It uses five-minute signed URLs for plain files or as a fallback, and passes through legacy absolute URLs. [Snapshots](../src/components/CameraModal.tsx#L55) come from a canvas. [Voice recordings](../src/components/VoiceRecorderModal.tsx#L56) use `MediaRecorder` and a browser interval targeting 120 seconds, not a hardware timer.
5. **Administer rooms.** [Four server functions](../src/lib/roomAdmin.functions.ts) handle room deletion, clearing messages, listing rooms and site-wide room deletion. [Auth middleware](../src/integrations/supabase/auth-middleware.ts#L34) verifies the caller; database functions check their role. The dashboard list uses the caller’s client. The service-role client is reserved for privileged operations such as cleanup. The [cleanup helper](../src/lib/admin.server.ts#L42) lists immediate room files in pages and attempts removal before deleting rows. It does not walk nested folders recursively. Verify file removal separately from row deletion.

## What the database actually stores

Use the [baseline migration](../supabase/legacy-migrations/20261212000000_windowchat.sql) and [generated database types](../src/integrations/supabase/types.ts#L15) as the contract. `messages.room_id` and `room_members.room_id` reference `rooms.id`. The user UUID columns are not foreign keys to Auth, so rows can outlive the Auth user they name. The SQL uses `pgcrypto` and `gen_random_uuid()`; it does not require `uuid-ossp` or Vault.

| Data                     | Verified behavior and migration consequence                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rooms` / `rooms_public` | Holds room ID, name, owner, password and recovery **hashes**, `is_site_admin` and the encryption flags. [Room creation](../supabase/legacy-migrations/20261212000000_windowchat.sql#L170) requires a recovery phrase of at least eight characters, reserves `avatars`/`admin`, and forces a password on a flagged admin room. The view omits hashes and is `security_invoker`. Selected room columns are also granted directly under RLS, which [My Rooms](../src/lib/rooms.ts#L48) uses. |
| `room_members`           | Links a room to an Auth user ID and holds join and read timestamps. Clients may read members of their own rooms and update only their own `last_read_at`. [Membership and ownership helpers](../supabase/legacy-migrations/20261212000000_windowchat.sql#L115) take just `p_room_id`; the caller comes from `auth.uid()`.                                                                                                                                                                 |
| `messages`               | The [insert](../src/lib/chat.ts#L154) uses `content`, `file_name` and `file_size`. `room_id` is required and the row must name the caller as `sender_user_id`; members can read rows but no client can update or delete them. `media_path`, `media_type`, `media_encrypted`, `duration_seconds`, `file_size` may be null.                                                                                                                                                          |
| `profiles`               | The [trigger](../supabase/legacy-migrations/20261212000000_windowchat.sql#L152) is `set_user_tag`, calling `assign_user_tag()` on insert; a normal insert replaces any supplied tag. `shares_room_with(_user_id)` covers self and users with shared rooms. Clients may insert/update their own row and read roommates' profiles.                                                                                                                                                          |
| `auth_attempts`          | [Columns](../supabase/legacy-migrations/20261212000000_windowchat.sql#L86): `id`, `room_id`, `attempted_at`. No IP column and no client grants. Ten attempts per room per ten minutes, counting successes; old rows are not pruned automatically.                                                                                                                                                                                                                                         |
| Storage objects          | [Room files](../src/lib/chat.ts#L61) use `<roomId>/<randomUUID>.<ext>`. [Avatars](../src/lib/profiles.ts#L37) use `avatars/<userId>/<randomUUID>.<ext>` in the same bucket, not a fixed `avatar` filename. Encryption changes the bytes and upload MIME type, not the generated extension. Copy actual objects by their stored paths; do not assume an `.enc` suffix.                                                                                                              |

**Room admin and site admin are different.** The former is the room's `admin_user_id`. [Site administration](../supabase/legacy-migrations/20261212000000_windowchat.sql#L256) depends on membership in any room whose `is_site_admin` is true. The baseline creates no such room, so there is no default administrator. See the provisioning steps in the [operations guide](OPERATIONS.md#self-hosting). [Changing a room password](../supabase/legacy-migrations/20261212000000_windowchat.sql#L245) does not revoke existing memberships.

## Encryption compatibility

The browser generates an AES-256-GCM room key. Each encrypted payload has a fresh 12-byte initialization vector (IV). **Copy encrypted data unchanged.** An operator does not need users' keys to move the data.

| Item                                                  | Representation                                                                                                                                                         |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Room key](../src/lib/roomCrypto.ts#L21)              | Base64 in the user's `localStorage` under `encKey:<roomId>`. The invite shares it separately from the database. The app keeps one current key per room on that origin. |
| [Encrypted text](../src/lib/roomCrypto.ts#L57)        | `messages.content` is a JSON **string** with base64 `iv` and `ct` fields, not an `enc:v1:` string. Plaintext and ciphertext may coexist in history.                    |
| [Encrypted attachment](../src/lib/roomCrypto.ts#L101) | The first 12 bytes are the IV, followed by the AES-GCM output, including its authentication tag. Preserve the bytes and the message's encryption flag.                 |
| Outside room encryption                               | Room and sender identifiers, profile information, avatars, timestamps, filenames, sizes and durations. Plain rooms do not encrypt message bodies or attachments.       |

**Missing-key behaviour:** text and attachments behave the same way. The [chat form](../src/components/ChatRoom.tsx#L465) waits for the room settings, blocks sending while the room is encrypted and this device has no key, explains how to paste the key, and keeps the draft. [sendMessage](../src/lib/chat.ts#L140) additionally refuses to write plaintext unless the caller passes `encrypted: false`, so a forgotten key can no longer silently downgrade a message. Plain rooms send normally.

## What an independent deployment needs

- A host for **both** browser assets and the TanStack Start server. [Vite configuration](../vite.config.ts) is a plain Vite + TanStack Start + Nitro `node-server` setup with no provider preset, and `package-lock.json` resolves only from the public npm registry.
- A **new, empty** Supabase deployment with anonymous Auth, PostgreSQL 15+, the data API, Realtime and private file storage. Apply the [baseline](../supabase/legacy-migrations/20261212000000_windowchat.sql) once. The repo contains SQL, not users, messages or storage bytes.
- [Browser build](../src/integrations/supabase/client.ts#L32): `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. This app does not read `VITE_SUPABASE_PROJECT_ID`.
- [Server runtime](../src/integrations/supabase/auth-middleware.ts#L36): `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for the same project. Inject `SUPABASE_SERVICE_ROLE_KEY` **only** into the [server's privileged client](../src/integrations/supabase/client.server.ts#L35), never into a frontend build.
- Optional `APP_ORIGIN` so `/sitemap.xml` emits absolute URLs behind a proxy.

Follow the the [go-live checklist](OPERATIONS.md#go-live-checklist):
schema tests and a build do not prove a live Supabase stack or browser behaviour.

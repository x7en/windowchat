# API Reference

This document covers the server functions, database functions, and lib
modules that form WindowChat's API surface.

## Server Functions

Server functions are defined with `createServerFn` from TanStack Start.
They run on the server and are called from the client via RPC.

### `src/lib/roomAdmin.functions.ts`

| Function                   | Purpose                              | Auth       |
| -------------------------- | ------------------------------------ | ---------- |
| `siteAdminListRooms`       | List all rooms with member counts    | Site admin |
| `siteAdminDeleteRoom`      | Delete a room and its data           | Site admin |
| `siteAdminInactiveCount`   | Count users inactive 90+ days        | Site admin |
| `siteAdminCleanupInactive` | Delete inactive users + recycle tags | Site admin |
| `siteAdminMetrics`         | Collect system metrics               | Site admin |

### `src/lib/admin.server.ts`

| Function            | Purpose                          | Auth         |
| ------------------- | -------------------------------- | ------------ |
| `purgeOrphanData()` | Remove orphaned storage objects  | Service role |
| `purgeEverything()` | Delete all data (nuclear option) | Service role |
| `collectMetrics()`  | Gather DB/storage stats          | Service role |
| `rateLimited()`     | Check rate limit for a key       | Internal     |

## Client Lib Modules

### `src/lib/rooms.ts`

Room lifecycle management.

| Function             | Signature                                      | Description                        |
| -------------------- | ---------------------------------------------- | ---------------------------------- |
| `createRoom`         | `(name, password?, recovery?) → Promise<Room>` | Create a new chat room             |
| `joinRoom`           | `(roomId, password?) → Promise<boolean>`       | Join a room with optional password |
| `reclaimAdmin`       | `(roomId, recoveryPhrase) → Promise<boolean>`  | Reclaim admin via recovery phrase  |
| `changeRoomPassword` | `(roomId, newPassword) → Promise<void>`        | Change room password               |
| `setRoomEncryption`  | `(roomId, enabled) → Promise<void>`            | Toggle room encryption             |
| `enableRoomTotp`     | `(roomId, secret) → Promise<void>`             | Enable TOTP for a room             |
| `disableRoomTotp`    | `(roomId) → Promise<void>`                     | Disable TOTP                       |
| `getRoomCode`        | `(roomId) → Promise<string>`                   | Get the room's join code           |

### `src/lib/chat.ts`

Message sending and media management.

| Function          | Signature                                        | Description                   |
| ----------------- | ------------------------------------------------ | ----------------------------- |
| `sendMessage`     | `(roomId, content, type?) → Promise<void>`       | Send a text or media message  |
| `fetchMessages`   | `(roomId, limit?, before?) → Promise<Message[]>` | Fetch paginated messages      |
| `uploadChatMedia` | `(roomId, file) → Promise<MediaUpload>`          | Upload a media attachment     |
| `removeChatMedia` | `(roomId, path) → Promise<void>`                 | Delete a media object         |
| `createMediaUrl`  | `(roomId, path) → Promise<string>`               | Create a signed URL for media |

### `src/lib/profiles.ts`

User profile management.

| Function         | Signature                          | Description                           |
| ---------------- | ---------------------------------- | ------------------------------------- |
| `saveProfile`    | `(profile) → Promise<void>`        | Save display name, bio, status, theme |
| `uploadAvatar`   | `(userId, file) → Promise<string>` | Upload avatar image                   |
| `updatePresence` | `(roomId) → Promise<void>`         | Ping presence (every 30s)             |
| `getProfiles`    | `(userIds) → Promise<Profile[]>`   | Batch fetch profiles                  |

### `src/lib/totp.ts`

TOTP URI generation.

| Function          | Signature                          | Description                      |
| ----------------- | ---------------------------------- | -------------------------------- |
| `generateTotpUri` | `(secret, label, digits) → string` | Generate a TOTP URI for QR codes |
| `verifyTotp`      | `(secret, code, step?) → boolean`  | Verify a TOTP code               |

### `src/lib/roomCrypto.ts`

Room message encryption.

| Function          | Signature                             | Description                |
| ----------------- | ------------------------------------- | -------------------------- |
| `encryptMessage`  | `(plaintext, key) → Promise<string>`  | AES-GCM encrypt            |
| `decryptMessage`  | `(ciphertext, key) → Promise<string>` | AES-GCM decrypt            |
| `generateRoomKey` | `() → Promise<CryptoKey>`             | Generate a new AES-GCM key |
| `exportKey`       | `(key) → Promise<string>`             | Export key as base64       |
| `importKey`       | `(base64) → Promise<CryptoKey>`       | Import key from base64     |

### `src/lib/exifStrip.ts`

Attachment sanitization.

| Function             | Signature                | Description                      |
| -------------------- | ------------------------ | -------------------------------- |
| `sanitizeAttachment` | `(file) → Promise<File>` | Strip EXIF, validate magic bytes |
| `stripImageMetadata` | `(blob) → Promise<Blob>` | Canvas re-encode for images      |
| `stripVideoMetadata` | `(blob) → Promise<Blob>` | Remove video metadata            |
| `parseGifMetadata`   | `(bytes) → GifInfo`      | Binary GIF parser                |

## SQL Functions

All functions are `SECURITY DEFINER` with `search_path = ''` unless noted.

### Room Management

| Function                                      | Purpose                           |
| --------------------------------------------- | --------------------------------- |
| `create_room(name, password, recovery)`       | Create a room                     |
| `join_room(room_id, password)`                | Join with password check          |
| `reclaim_admin(room_id, recovery)`            | Reclaim admin via recovery        |
| `kick_room_member(room_id, user_id)`          | Remove a member                   |
| `ban_room_member(room_id, user_id)`           | Ban a user                        |
| `set_room_encryption(room_id, enabled)`       | Toggle encryption                 |
| `change_room_password(room_id, new_password)` | Change password                   |
| `assign_user_tag()`                           | Assign a random tag to a new user |
| `cleanup_inactive_users()`                    | Delete users inactive 90+ days    |
| `get_inactive_user_count()`                   | Count inactive users              |
| `set_prevent_deletion(user_id, flag)`         | Protect a user from auto-delete   |

### POLARIS TOTP

| Function                                | Purpose       |
| --------------------------------------- | ------------- |
| `enable_identity_totp(room_id, secret)` | Enable Key A  |
| `disable_identity_totp(room_id)`        | Disable Key A |
| `verify_identity_totp(room_id, code)`   | Verify Key A  |
| `enable_password_totp(room_id, secret)` | Enable Key B  |
| `disable_password_totp(room_id)`        | Disable Key B |
| `verify_password_totp(room_id, code)`   | Verify Key B  |

### Maintenance

| Function                          | Purpose                         |
| --------------------------------- | ------------------------------- |
| `cleanup_auth_attempts()`         | Delete old auth attempt records |
| `site_admin_delete_room(room_id)` | Delete room + cleanup storage   |
| `site_admin_list_rooms()`         | List all rooms with stats       |

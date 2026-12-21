# Data Model

This document describes the database schema and entity relationships.

## Entity Relationship Diagram (Text)

```
┌──────────────┐       ┌──────────────┐       ┌──────────────┐
│  auth.users  │       │   profiles   │       │    rooms     │
│──────────────│       │──────────────│       │──────────────│
│ id (PK)      │──1:1──│ user_id (PK) │       │ id (PK)      │
│ created_at   │       │ display_name │       │ name         │
│              │       │ bio          │       │ admin_user_id│──┐
└──────────────┘       │ status       │       │ created_by   │──┘
                       │ theme_color  │       │ password_hash│  │
                       │ is_site_admin│       │ recovery_hash│  │
                       │ user_tag     │       │ is_encrypted │  │
                       │ last_seen_at │       │ room_code    │  │
                       │ prevent_del  │       │ totp_secret  │  │
                       └──────────────┘       │ identity_totp│  │
                                              │ password_totp│  │
                                              └──────────────┘  │
                                                                   │
                    ┌──────────────┐       ┌──────────────┐       │
                    │ room_members │       │   messages   │       │
                    │──────────────│       │──────────────│       │
                    │ room_id (FK) │──┐    │ id (PK)      │       │
                    │ user_id (FK) │──┼──1 │ room_id (FK) │──N:1──┘
                    │ last_read_at │  │:N  │ sender_user_id│
                    │ joined_at    │  │    │ content      │
                    └──────────────┘  │    │ media_type   │
                                      │    │ media_path   │
                    ┌──────────────┐  │    │ created_at   │
                    │  room_bans   │  │    └──────────────┘
                    │──────────────│  │
                    │ room_id (FK) │──┘
                    │ user_id (FK) │
                    │ banned_at    │
                    └──────────────┘

                    ┌──────────────┐       ┌──────────────┐
                    │user_public_  │       │ key_packages │
                    │   keys       │       │──────────────│
                    │──────────────│       │ id (PK)      │
                    │ user_id (FK) │       │ room_id (FK) │
                    │ public_key   │       │ sender_user_id│
                    │ created_at   │       │ recipient_id │
                    └──────────────┘       │ encrypted_key│
                                           │ created_at   │
                    ┌──────────────┐       └──────────────┘
                    │auth_attempts │
                    │──────────────│
                    │ id (PK)      │
                    │ room_id (FK) │
                    │ user_id      │
                    │ attempted_at │
                    └──────────────┘
```

## Tables

### `auth.users` (Supabase managed)

- `id` (UUID, PK) — anonymous user identity
- `created_at` (timestamptz) — account creation time

### `profiles`

- `user_id` (UUID, PK) — references `auth.users.id` (no FK enforced)
- `display_name` (text) — user's display name
- `bio` (text, max 300) — user's bio
- `status` (text) — status preset
- `theme_color` (text) — one of 10 theme colors
- `is_site_admin` (boolean) — site admin flag
- `user_tag` (text) — recycled random tag for display
- `last_seen_at` (timestamptz) — last presence ping
- `prevent_deletion` (boolean) — protects from auto-delete
- `updated_at` (timestamptz) — auto-updated by trigger

### `rooms`

- `id` (text, PK) — slugified room name
- `name` (text) — full room name
- `admin_user_id` (UUID) — references `auth.users.id`
- `created_by` (UUID) — references `auth.users.id`
- `password_hash` (text, nullable) — bcrypt hash
- `recovery_hash` (text, nullable) — bcrypt hash of recovery phrase
- `is_encrypted` (boolean) — encryption enabled
- `room_code` (text, nullable) — short join code
- `totp_secret` (text, nullable) — legacy TOTP secret
- `identity_totp_secret` (text, nullable) — POLARIS Key A
- `password_totp_secret` (text, nullable) — POLARIS Key B

### `room_members`

- `room_id` (text, FK → rooms) — composite PK with user_id
- `user_id` (UUID) — references `auth.users.id`
- `last_read_at` (timestamptz) — for unread tracking
- `joined_at` (timestamptz)

### `messages`

- `id` (UUID, PK)
- `room_id` (text, FK → rooms)
- `sender_user_id` (UUID) — references `auth.users.id`
- `content` (text) — ciphertext if encrypted
- `media_type` (text) — text/image/video/document/audio
- `media_path` (text, nullable) — storage path
- `created_at` (timestamptz)

### `room_bans`

- `room_id` (text, FK → rooms) — composite PK with user_id
- `user_id` (UUID)
- `banned_at` (timestamptz)

### `user_public_keys`

- `user_id` (UUID) — references `auth.users.id`
- `public_key` (text) — ECDH P-256 public key, base64
- `created_at` (timestamptz)

### `key_packages`

- `id` (UUID, PK)
- `room_id` (text, FK → rooms)
- `sender_user_id` (UUID)
- `recipient_user_id` (UUID)
- `encrypted_key` (text) — ECDH-encrypted room key
- `created_at` (timestamptz)

### `auth_attempts`

- `id` (UUID, PK)
- `room_id` (text)
- `user_id` (UUID, nullable)
- `attempted_at` (timestamptz) — auto-deleted after 30 minutes

## Views

### `rooms_public`

- `id`, `name` — readable by authenticated users
- **Does NOT include** `admin_user_id`, `room_code`, or secrets

## RLS Policies

Every table has Row-Level Security enabled:

- `profiles` — users can read their own + profiles of roommates
- `rooms` — readable by members only (except via `rooms_public` view)
- `messages` — readable/writable by room members only
- `room_members` — readable by room members, insert by room members
- `room_bans` — readable by room admin
- `user_public_keys` — readable by authenticated users
- `key_packages` — readable by recipient only

## SECURITY DEFINER Functions

51 functions run with elevated privileges (`SECURITY DEFINER`,
`search_path = ''`). These handle operations that RLS would block:

- Room creation, joining, reclaiming
- Password changes, TOTP enrollment
- Member kicking/banning
- Cleanup operations
- Site admin operations

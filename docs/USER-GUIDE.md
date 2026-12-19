# WindowChat User Guide

A guide for end-users of WindowChat.

## Getting Started

1. **Open the site** in your browser. A login modal appears — no account
   needed.
2. **Enter a screen name.** This is your display name in chat rooms. You
   can change it later.
3. **Create a room** or **join an existing room** using a room ID.

## Creating a Room

1. Click **"Create Room"** in the login modal.
2. Enter a **room name** — this is shown to members.
3. Optionally set a **password** — required to join.
4. Optionally set a **recovery phrase** — lets you reclaim admin access
   if you lose your session.
5. Click **Create**. You'll see:
   - **Room ID** — share this so others can join.
   - **Invite text** — copy this to share room ID + password together.
   - **Encryption key** — if encryption is enabled, share this separately.

## Joining a Room

1. Click **"Join Room"** in the login modal.
2. Enter the **Room ID** you received from the room creator.
3. Enter the **password** if the room has one.
4. If the room is encrypted, paste the **encryption key** when prompted.

## Using the Chat

### Sending Messages

- Type in the input bar at the bottom and press **Enter** to send.
- Press **Shift+Enter** for a new line.
- The send button (flying paper plane icon) sends your message.

### Sending Media

- **Attachments**: Click the attachment icon to select a file.
- **Camera**: Click the camera icon to take a snapshot.
- **Voice message**: Click "Voice message" to record audio.
- **Emoji**: Click the emoji icon (yummy face) to pick an emoticon.

### Message Types

- **Text** — plain text messages
- **Images** — JPEG, PNG, WebP, GIF (metadata stripped automatically)
- **Video** — MP4, WebM
- **Audio** — voice messages and audio files
- **Documents** — PDF, TXT, etc.

## Managing Your Profile

1. Click your **screen name** or avatar in the chat header.
2. Set your **display name**, **bio** (max 300 chars), and **status**.
3. Choose a **theme color** from 10 available colors.
4. Upload an **avatar** (max 2 MB, JPEG/PNG/WebP/GIF).
5. Check **"Keep my account"** to prevent automatic deletion after 90 days
   of inactivity.

## Room Settings (Admin Only)

If you created the room, you can:

- **Change the room password** — Settings → Password
- **Change the recovery phrase** — Settings → Recovery
- **Toggle encryption** — Settings → Encryption (note: once enabled,
  turning it off leaves subsequent messages unencrypted)
- **View the encryption key** — Settings → Show Key
- **Enable POLARIS TOTP** — Settings → POLARIS (dual TOTP for
  high-security rooms)
- **Clear messages** — removes all messages from the room
- **Delete the room** — permanent, no undo

## Presence and Status

- A **green dot** next to a name means the user is online.
- Your presence updates every 30 seconds while you have the room open.
- Your **status** (e.g., "Be right back", "Away") is shown to other members.

## Typing Indicators

When someone is typing, you'll see "X is typing..." at the bottom of the
message list.

## Encryption

### How it works

- The room admin generates an encryption key when enabling encryption.
- All messages and attachments are encrypted with AES-GCM 256 before
  sending to the server.
- The server stores only ciphertext — it cannot read your messages.
- The encryption key is stored in your browser's localStorage.

### Sharing the key

- New members need the encryption key to read the room's history.
- Share the key through a secure channel (in person, separate messaging app).
- The "Show encryption key" dialog displays the key for copying.

### Key rotation

- The room admin can rotate the encryption key.
- After rotation, all members need the new key.
- Old messages remain encrypted with the old key.

## POLARIS (Dual TOTP)

For high-security rooms, the admin can enable POLARIS:

- **Key A (Identity)**: 5-digit TOTP code, verified on each access.
- **Key B (Password)**: 8-digit TOTP code, acts as an additional password.
- Both keys are enrolled separately using authenticator apps (Google
  Authenticator, Authy, etc.).
- The **recovery phrase** bypasses both TOTP keys to prevent lockout.

## Leaving a Room

- Close the browser tab or navigate away.
- Your membership persists — you can rejoin with the room ID and password.
- Clearing site data (cookies, localStorage) creates a new identity and
  loses room access.

## Privacy

- **Anonymous**: No email or phone required.
- **EXIF stripping**: All image metadata is removed on upload.
- **Local keys**: Encryption keys never leave your browser.
- **No tracking**: No analytics, no third-party scripts (except Supabase).
- **CSP**: Strict Content Security Policy blocks unauthorized scripts.

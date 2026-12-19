# Frequently Asked Questions

## General

### What is WindowChat?

WindowChat is an anonymous, end-to-end encrypted chat application with a
Windows 98 / MSN Messenger aesthetic. It supports text, images, video,
voice messages, and file sharing in password-protected rooms.

### Is it free to use?

The code is open-source under the MIT license. You can self-host it for
free. Running it requires a Supabase project (free tier available).

### Do I need to install anything?

No. WindowChat runs entirely in the browser. No app installation, no
browser extensions, no plugins.

## Privacy & Security

### Is my identity anonymous?

Yes. WindowChat uses Supabase anonymous auth. No email, no phone number,
no account is required. Your identity is a random UUID stored in your
browser. Clearing site data creates a new identity.

### Are my messages encrypted?

End-to-end encryption is optional per room. When enabled, messages and
attachments are encrypted with AES-GCM 256. The encryption key is stored
only in your browser's localStorage and is never sent to the server.

### Can the server read my encrypted messages?

No. When encryption is enabled, the server only stores ciphertext. The
encryption key never leaves your browser (except when you manually share
it with room members).

### What happens if I lose my encryption key?

Encrypted messages for that room become unreadable on that device. The
recovery phrase does NOT recover the encryption key — it only recovers
admin access. You need the encryption key from another member to read
the history.

### What data does the server store?

- Room metadata (name, ID, admin user ID, settings)
- Message ciphertext (if encrypted) or plaintext (if not)
- User profiles (display name, bio, status, theme color, avatar)
- Presence data (last seen timestamp)
- Auth attempt records (for rate limiting, auto-deleted after 30 minutes)

### How are inactive users handled?

Users inactive for 90+ days are eligible for automatic cleanup. Their
profile, messages, and room memberships are deleted. Room admins and users
marked with `prevent_deletion` are protected. The cleanup can be triggered
manually from the POLARIS dashboard.

## Rooms

### How do I create a room?

Click "Create Room" in the login modal. Enter a room name, optional
password, and optional recovery phrase. You'll receive a room ID and
invite text to share.

### How do I share a room invite?

The invite text includes the room ID and (optionally) the password and
encryption key. Share it through any secure channel. For encrypted rooms,
share the encryption key separately from the room ID for better security.

### Can I see my room ID?

Yes. Every room creator can see their room ID. It's shown in the room
settings panel and in the invite text.

### What is the recovery phrase?

The recovery phrase lets you reclaim admin access if you lose your session.
It bypasses both POLARIS TOTP mechanisms (if enabled) to prevent permanent
lockout. After recovery, TOTP must be re-enrolled.

### What is POLARIS?

POLARIS is an optional dual-TOTP security system for high-security rooms:

- **Key A** (5-digit): verifies identity
- **Key B** (8-digit): acts as an additional password
- Both keys are completely independent — separate secrets, separate
  enrollment, separate verification.
- POLARIS is dashboard-only, not in regular chat rooms.

### Can I delete a room?

Only the room admin or a site admin can delete a room. Deletion is
permanent — there is no undo and no soft-delete. All messages, media,
and memberships are removed.

## Media

### What file types are supported?

- **Images**: JPEG, PNG, WebP, GIF
- **Video**: MP4, WebM
- **Audio**: MP3, WAV, OGG, WebM (voice messages)
- **Documents**: PDF, TXT, and common formats
- **Blocked**: SVG (security), HTML (security), EXE, BAT, and other
  executable types

### What is the max file size?

10 MB per file. The storage bucket allows 12 MB to account for encryption
overhead.

### Are my photos stripped of metadata?

Yes. All uploaded images are processed through EXIF stripping — GPS
coordinates, camera info, timestamps, and other metadata are removed
before storage. GIFs are processed through a binary metadata parser.

### How do voice messages work?

Voice messages are recorded in-browser via `MediaRecorder`. The
visualizer uses actual microphone input (raw-sample min/max per pixel
column) — no fake animations. The microphone is never connected to the
audio output (prevents feedback).

## Self-Hosting

### What do I need to self-host?

1. A Supabase project (free tier works)
2. A hosting platform (Vercel, a VPS, or Docker)
3. Node.js 22.12+ if self-hosting without Docker

See [Deployment Guide](DEPLOYMENT.md) for full instructions.

### Can I use my own domain?

Yes. Set `APP_ORIGIN` to your domain for correct sitemap URLs. Put the app
behind an HTTPS reverse proxy (Caddy, nginx).

### Does it work offline?

No. WindowChat requires a connection to Supabase for real-time messaging
and storage. A service worker for offline support is planned.

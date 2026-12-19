# POLARIS Admin Guide

This guide covers the POLARIS site admin dashboard and room administration.

## Site Admin

### Becoming a Site Admin

Site admin status is set at the database level. A user must be a room
admin of a designated room with `is_site_admin = true`:

```sql
UPDATE profiles SET is_site_admin = true WHERE user_id = '<your-uuid>';
```

Only existing site admins or database-level access can grant this. There
is no UI for self-promotion.

### Accessing the Dashboard

Once `is_site_admin = true`, a "POLARIS" button appears in the chat
header. Click it to open the dashboard.

## POLARIS Dashboard

### Rooms Panel

- Lists all rooms with member counts and creation dates.
- **Delete Room** — removes the room, its messages, media, and memberships.
  Storage objects are cleaned up via the server function. This is
  permanent — no undo.
- **Clear Messages** — removes all messages but keeps the room.

### Metrics Panel

- Total users, rooms, messages, storage size
- Active users (seen in last 24 hours)
- Orphaned storage objects count

### Inactive User Cleanup

- **Count** — shows how many users are inactive (90+ days since last seen)
  and eligible for deletion.
- **Cleanup** — deletes inactive users. Protected users
  (`prevent_deletion = true`) are skipped. Room admins are protected.
  User tags are recycled for reuse.
- This function can also be scheduled via `pg_cron` if the extension is
  installed. Otherwise, run it manually periodically.

### Credentials Panel

- Shows the server's Supabase configuration status
- Verifies the service role key is present
- Shows the database connection status

## Room Administration

### Room Admin Privileges

The room creator is the admin. Admins can:

- Change the room password
- Change the recovery phrase
- Toggle encryption
- View and share the encryption key
- Rotate the encryption key
- Enable/disable POLARIS TOTP (Key A and Key B)
- Clear messages
- Delete the room
- Kick and ban members

### POLARIS Dual-TOTP

POLARIS adds two independent TOTP layers to room access:

**Key A — Identity (5-digit)**

- Verified when a user attempts to join or reclaim admin access.
- Enroll via an authenticator app QR code.
- Each enrollment generates a new secret — the old one is replaced.

**Key B — Password (8-digit)**

- Acts as an additional password gate.
- Enrolled separately from Key A.
- Completely independent — separate secret, separate verification.

**Recovery**

- The recovery phrase bypasses BOTH Key A and Key B.
- This prevents permanent lockout if TOTP secrets are lost.
- After recovery, TOTP must be re-enrolled.

**Key Independence**
Key A and Key B are:

- ✅ Separate secrets (not derived from each other)
- ✅ Separately enrolled (different QR codes)
- ✅ Separately verified (different code lengths)
- ✅ Separately enabled/disabled

### Member Management

- **Kick** — removes a member from the room. They can rejoin with the
  password.
- **Ban** — blocks a user from rejoining. Banned by `user_id`, so
  anonymous users who clear their identity can bypass a ban.

## Security Operations

### Orphan Cleanup

Run `purgeOrphanData()` to remove storage objects that no longer have a
corresponding database row. This should be run periodically to reclaim
storage space.

### Purge Everything

`purgeEverything()` is the nuclear option — it deletes ALL data (all
rooms, messages, profiles, memberships). Use only in emergencies. Requires
the service role key.

### Monitoring

- `/healthz` — check if the server is alive.
- Structured logs — JSON lines on stdout/stderr. In production, route
  these to a log aggregation service.
- Error tracking — set `SENTRY_DSN` to enable automatic error reporting.

## Backup and Recovery

### Database

Supabase provides automatic daily backups on paid plans. For self-hosted:

```bash
pg_dump $DATABASE_URL > backup-$(date +%Y%m%d).sql
```

### Storage

Supabase Storage backups are included in the Supabase backup. For
self-hosted, back up the storage bucket separately.

### Encryption Keys

**Encryption keys are NOT in any backup.** They exist only in members'
browser localStorage. A database backup cannot restore encrypted message
access. Losing a key loses that room's encrypted history for that device.

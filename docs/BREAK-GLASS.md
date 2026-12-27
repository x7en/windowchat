# Break-Glass: Emergency Recovery Procedures

**Keep this document in your password manager (e.g. Bitwarden).**
Every snippet below has been tested on a copy of the database and holds no secrets.
The Supabase dashboard login does not depend on the app, so it is always the last door.

Last updated: 2026-12-12.

---

## 1. How to turn every security flag off

Every Batch B enforcement ships behind a flag in the `polaris_security_flags` table.
If anything goes wrong, turn them all off at once:

```sql
UPDATE public.polaris_security_flags
SET enforce_step_up = false,
    enforce_admin_session = false,
    enforce_idle_timeouts = false,
    enforce_totp_replacement = false,
    enforce_cleanup_dry_run = false;
```

This restores today's behavior instantly. No restart needed — the functions
read the flag on every call.

To check the current state:

```sql
SELECT enforce_step_up, enforce_admin_session, enforce_idle_timeouts,
       enforce_totp_replacement, enforce_cleanup_dry_run
FROM public.polaris_security_flags;
```

---

## 2. How to make a given account the site admin again

If you lose access to the POLARIS admin account and the recovery path is not
working, you can make any account the site admin directly in the Supabase
SQL editor:

**Step 1:** Find the user's UUID (replace with the email or anonymous ID):

```sql
SELECT id, email FROM auth.users ORDER BY created_at DESC LIMIT 10;
```

**Step 2:** Set that user as the admin of the POLARIS room:

```sql
UPDATE public.rooms
SET admin_user_id = '<user-uuid>'
WHERE is_site_admin = true;
```

**Step 3:** Remove any bans on that user:

```sql
DELETE FROM public.room_bans
WHERE user_id = '<user-uuid>';
```

The user can now log in normally and is the POLARIS admin. They do **not**
need the recovery phrase or TOTP for this path — the Supabase SQL editor
bypasses all app-level auth.

---

## 3. How to read recovery alerts

> **H7 note:** The alert email is wired through a database trigger
> (`trigger_recovery_alert_webhook`) that calls the `recovery-alert` Edge
> Function via `pg_net`. For the email to fire, the owner must:
> 1. Set `supabase_functions_url` in `app_settings` (the project's Edge
>    Function base URL).
> 2. Set `recovery_webhook_secret` in `app_settings` (a random string that
>    matches the `RECOVERY_WEBHOOK_SECRET` Edge Function secret).
> 3. Set the Edge Function secrets: `RECOVERY_ALERT_EMAIL`,
>    `RESEND_API_KEY`, `RECOVERY_ALERT_FROM`, `RECOVERY_WEBHOOK_SECRET`.
> 4. Run migration `20270203` (creates the trigger).
> Until all four are done, nobody is emailed — check `polaris_recovery_alerts`
> manually (below).

Recovery attempts (code or phrase) are logged in `polaris_recovery_alerts`:

```sql
SELECT id, room_id, method, status, actor_ip, created_at
FROM public.polaris_recovery_alerts
ORDER BY created_at DESC
LIMIT 20;
```

- `method` is `'code'` (recovery code) or `'phrase'` (recovery phrase).
- `status` is `'pending'`, `'completed'`, or `'cancelled'`.
- `actor_ip` is the IP hash (not the raw IP, since the C1 migration).

Check if anyone has been trying to guess recovery codes:

```sql
SELECT room_id, count(*) as attempts, max(created_at) as latest
FROM public.polaris_recovery_alerts
GROUP BY room_id
ORDER BY attempts DESC;
```

---

## 4. How to reset the POLARIS TOTP secrets

If the TOTP secrets are lost or corrupted, you can clear them so the admin
can re-enroll:

```sql
-- Clear Key A (identity_totp) and Key B (totp_secret)
UPDATE public.rooms
SET identity_totp_secret = NULL,
    totp_secret = NULL
WHERE is_site_admin = true;
```

The admin can then call `enable_identity_totp` and `enable_room_totp` from
the app to set up new authenticator entries.

---

## 5. How to end all active admin sessions

If you suspect a session was stolen, end them all:

```sql
UPDATE public.polaris_admin_sessions
SET ended_at = now()
WHERE ended_at IS NULL;
```

Every active session is immediately invalidated. The admin must start a new
session from the app.

---

## 6. The last door: Supabase dashboard

If the app is completely broken or the database is in a bad state:

1. Log in to the [Supabase dashboard](https://supabase.com/dashboard).
2. Go to your project (`qliizdkndighyquddoqk`).
3. Open the SQL Editor.
4. Run any of the snippets above.

The dashboard does not depend on the app code, the Vercel deployment, or
any auth flag. It is always available.

---

## 7. Backup reminder

Before running any migration on the live database:

1. Go to Database → Backups in the Supabase dashboard.
2. Create a backup (or verify the latest automatic backup is recent).
3. Download the backup and store it encrypted (e.g. as a Bitwarden attachment).
   It contains secrets.
4. Run the migration in the SQL Editor.
5. Run the health check SQL (from the review) to verify.
6. Open a **private window** and log in to POLARIS to confirm.

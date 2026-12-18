# Legacy Migrations — DO NOT USE

These migrations are from an earlier, insecure version of the app. They are
kept only for historical reference and are **not** run by the Supabase CLI.

## Security issues in these files

- `20260728...sql` stores a **plaintext password** (`secret123`) directly
  in the `password_hash` column without hashing.
- Messages had **no RLS** — "Anyone can read messages" / "Anyone can post
  messages" policies granted access to the `anon` role.
- Storage had **public read/upload** policies with no membership check.

## Current secure migrations

The active migrations in `supabase/migrations/` use bcrypt hashing
(`extensions.crypt` + `gen_salt('bf')`), per-user rate limiting, RLS on
every table, and membership-checked storage policies. Only those migrations
are applied to new deployments.

// Shared test database setup helpers.
// This file is NOT a .test.mjs file, so the test runner won't execute it directly.
// Other test files import createTotpDb() and setCurrentUser() from here.

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFile } from "node:fs/promises";

/** Standard recovery phrase used across all tests — must be >= 8 chars. */
export const TEST_RECOVERY = "test-phrase";

const MIGRATIONS = [
  "20261212000000_windowchat.sql",
  "20261213000000_rate_limiter_fix.sql",
  "20261214000000_kick_room_member.sql",
  "20261215000000_rotate_message_content.sql",
  "20261216000000_room_bans_and_kick_update.sql",
  "20261217000000_key_distribution_system.sql",
  // C-4: Migration 18 uses nested $$ (valid Postgres, but PGlite can't parse
  // it). Its statements are re-issued with distinct dollar-quote tags in
  // 20261231000000_batch6_fix_nested_dollar_quotes.sql, which PGlite applies.
  // On a real Postgres instance, migration 18 applies fine and the batch6
  // migration is a no-op (idempotent). This skip is PGlite-only.
  // 20261218000000_security_hardening.sql
  "20261219000000_totp_auth.sql",
  "20261220000000_polaris_dual_totp.sql",
  "20261221000000_polaris_digit_swap.sql",
  "20261222000000_room_code.sql",
  "20261223000000_set_recovery_phrase.sql",
  "20261224000000_strict_attachment_policies.sql",
  "20261225000000_profile_features.sql",
  "20261226000000_auto_delete_inactive.sql",
  "20261227000000_batch1_stop_the_bleeding.sql",
  "20261228000000_batch2_safe_auto_delete.sql",
  "20261229000000_batch3_encryption_lock.sql",
  "20261230000000_batch4_drop_old_functions.sql",
  "20261231000000_batch6_fix_nested_dollar_quotes.sql",
  "20270101000000_batch7_join_room_timing.sql",
  "20270102000000_batch5_m3_announcements_links.sql",
  "20270103000000_batch7_polaris_hardening.sql",
  "20270104000000_batch7_recovery_sessions.sql",
  "20270105000000_batch8_l2_missing_functions.sql",
];

export async function createTestDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;

    CREATE SCHEMA extensions;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE auth.current_user (id uuid);
    CREATE FUNCTION auth.uid() RETURNS uuid
      LANGUAGE sql STABLE AS $$ SELECT id FROM auth.current_user LIMIT 1 $$;

    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (
      id text PRIMARY KEY,
      name text,
      public boolean NOT NULL DEFAULT false,
      file_size_limit bigint
    );
    CREATE TABLE storage.objects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bucket_id text NOT NULL REFERENCES storage.buckets(id),
      name text NOT NULL,
      owner_id text,
      metadata jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION storage.foldername(path text) RETURNS text[]
      LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(path, '/') $$;
    CREATE POLICY unrelated_storage_policy ON storage.objects
      FOR SELECT TO authenticated USING (bucket_id = 'unrelated');

    GRANT USAGE ON SCHEMA public, auth, storage, extensions TO anon, authenticated, service_role;
    GRANT SELECT ON auth.current_user TO authenticated, service_role;
    GRANT SELECT, INSERT, DELETE ON auth.users TO authenticated, service_role;
    GRANT SELECT ON storage.buckets TO authenticated;
    GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid(), storage.foldername(text) TO authenticated, service_role;
  `);

  for (const file of MIGRATIONS) {
    const sql = await readFile(
      new URL(`../supabase/migrations/${file}`, import.meta.url),
      "utf8",
    );
    // Skip the freshness check in the initial migration that blocks non-empty databases.
    const cleaned = file === MIGRATIONS[0]
      ? sql.replace(/DO \$\$.*?RAISE EXCEPTION.*?\$\$;/s, "")
      : sql;
    await db.exec(cleaned);
  }

  return db;
}

export async function setCurrentUser(db, userId) {
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
}

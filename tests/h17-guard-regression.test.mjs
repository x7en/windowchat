import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// H17: Guard regression test — verifies key security guards exist in the
// function definitions after ALL migrations are applied. This catches the
// H1/H2 type of regression where a rewrite silently drops a guard.
//
// The test builds a database from empty, applies all migrations, then
// inspects each function's body via pg_get_functiondef. If a guard was
// dropped by a migration rewrite, the test fails.

async function createDbWithAllMigrations() {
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
      id text PRIMARY KEY, name text,
      public boolean NOT NULL DEFAULT false, file_size_limit bigint
    );
    CREATE TABLE storage.objects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bucket_id text NOT NULL REFERENCES storage.buckets(id),
      name text NOT NULL, owner_id text, metadata jsonb,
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
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  `);

  const dir = new URL("../supabase/migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
    await db.exec(sql);
  }
  return db;
}

async function getFunctionDef(db, funcSignature) {
  const r = await db.query(
    "SELECT pg_get_functiondef($1::regprocedure) AS def",
    [funcSignature],
  );
  return r.rows[0].def;
}

test("H17: kick_room_member uses member_ip_hashes (not join_ip)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.kick_room_member(text, uuid)");
  assert.match(def, /member_ip_hashes/,
    "kick_room_member must use member_ip_hashes (H1 guard: not join_ip)");
  assert.doesNotMatch(def, /join_ip/,
    "kick_room_member must NOT reference join_ip (H1 regression check)");
  await db.close();
});

test("H17: kick_room_member has session + step-up guards", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.kick_room_member(text, uuid)");
  assert.match(def, /has_active_admin_session/,
    "kick_room_member must check has_active_admin_session (G1 guard)");
  assert.match(def, /has_step_up.*sensitive/,
    "kick_room_member must check has_step_up('sensitive') (G1 guard)");
  await db.close();
});

test("H17: enable_room_totp has enforce_totp_replacement guard (H2)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.enable_room_totp(text, text, text)");
  assert.match(def, /enforce_totp_replacement/,
    "enable_room_totp must check enforce_totp_replacement (H2 guard)");
  await db.close();
});

test("H17: unban_room_member has session + step-up guards (H4)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.unban_room_member(text, uuid)");
  assert.match(def, /has_active_admin_session/,
    "unban_room_member must check has_active_admin_session (H4 guard)");
  assert.match(def, /has_step_up.*sensitive/,
    "unban_room_member must check has_step_up('sensitive') (H4 guard)");
  await db.close();
});

test("H17: disable_identity_totp has session + step-up guards (H5/T10)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.disable_identity_totp(text, text)");
  assert.match(def, /has_active_admin_session/,
    "disable_identity_totp must check has_active_admin_session (H5/T10 guard)");
  assert.match(def, /has_step_up.*critical/,
    "disable_identity_totp must check has_step_up('critical') (H5/T10 guard)");
  await db.close();
});

test("H17: record_step_up has rate limiting (H5)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.record_step_up(uuid, text, text)");
  assert.match(def, /check_stepup_rate_limit/,
    "record_step_up must call check_stepup_rate_limit (H5 guard)");
  await db.close();
});

test("H17: begin_totp_replacement has rate limiting (H5)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.begin_totp_replacement(text, text, text, text, text)");
  assert.match(def, /check_stepup_rate_limit/,
    "begin_totp_replacement must call check_stepup_rate_limit (H5 guard)");
  await db.close();
});

test("H17: begin_identity_totp_replacement has rate limiting (H5)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.begin_identity_totp_replacement(text, text, text, text, text)");
  assert.match(def, /check_stepup_rate_limit/,
    "begin_identity_totp_replacement must call check_stepup_rate_limit (H5 guard)");
  await db.close();
});

test("H17: join_room has IP collision safety net (H16)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.join_room(text, text, text)");
  assert.match(def, /check_ip_collision/,
    "join_room must call check_ip_collision (H16 guard)");
  await db.close();
});

test("H17: kick_room_member has IP collision safety net (H16)", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.kick_room_member(text, uuid)");
  assert.match(def, /check_ip_collision/,
    "kick_room_member must call check_ip_collision (H16 guard)");
  await db.close();
});

test("H17: polaris_recovery_codes not readable by authenticated (H3)", async () => {
  const db = await createDbWithAllMigrations();
  const r = await db.query(
    "SELECT has_table_privilege('authenticated','public.polaris_recovery_codes','SELECT') AS can_select, " +
    "has_table_privilege('authenticated','public.polaris_recovery_codes','DELETE') AS can_delete",
  );
  assert.equal(r.rows[0].can_select, false, "authenticated must NOT have SELECT (H3)");
  assert.equal(r.rows[0].can_delete, false, "authenticated must NOT have DELETE (H3)");
  await db.close();
});

test("H17: cleanup_auth_attempts not callable by anon (H5/L3c)", async () => {
  const db = await createDbWithAllMigrations();
  const r = await db.query(
    "SELECT has_function_privilege('anon','public.cleanup_auth_attempts()','EXECUTE') AS can_exec",
  );
  assert.equal(r.rows[0].can_exec, false, "anon must NOT have EXECUTE on cleanup_auth_attempts (H5/L3c)");
  await db.close();
});

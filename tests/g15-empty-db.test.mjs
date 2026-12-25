import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// G15: CI should build from empty DB and run behaviour tests.
//
// This test starts with a completely empty PGlite instance, applies ALL
// migration files in chronological order, then runs basic behaviour
// checks to verify the schema is functional end-to-end. If any migration
// has a syntax error, a missing dependency, or breaks a prior migration's
// objects, this test catches it.

const TEST_RECOVERY = "test-phrase";

/** All migration files in supabase/migrations/, sorted by filename (= chronological). */
async function listMigrations() {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const files = await readdir(dir);
  return files.filter((f) => f.endsWith(".sql")).sort();
}

/** Creates a fresh empty PGlite DB with the Supabase role/auth scaffolding
 *  that migrations expect, then applies every migration in order. */
async function createEmptyDbWithAllMigrations() {
  const db = new PGlite({ extensions: { pgcrypto } });

  // ── Supabase scaffolding (same as testDbHelper.mjs) ──────────────────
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

    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  `);

  // ── Apply every migration in order ───────────────────────────────────
  const migrations = await listMigrations();
  assert.ok(migrations.length >= 20,
    `expected ≥20 migration files, got ${migrations.length}`);

  for (const file of migrations) {
    const sql = await readFile(
      new URL(`../supabase/migrations/${file}`, import.meta.url),
      "utf8",
    );
    await db.exec(sql);
  }

  return db;
}

async function setCurrentUser(db, userId) {
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
}

test("G15: all migrations apply cleanly from empty DB", async () => {
  const db = await createEmptyDbWithAllMigrations();

  // Key tables must exist.
  const tables = await db.query(`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  `);
  const tableNames = tables.rows.map((r) => r.tablename);
  for (const expected of [
    "rooms",
    "messages",
    "profiles",
    "room_members",
    "key_packages",
    "app_settings",
    "polaris_admin_sessions",
    "room_bans",
    "ip_rate_limits",
  ]) {
    assert.ok(tableNames.includes(expected),
      `table "${expected}" must exist after all migrations`);
  }

  await db.close();
});

test("G15: create_room + direct message insert works end-to-end", async () => {
  const db = await createEmptyDbWithAllMigrations();

  const userId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [userId]);
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");

  // create_room returns jsonb with id and room_code.
  const roomResult = await db.query(
    `SELECT public.create_room('g15room', 'pass123', '${TEST_RECOVERY}', false) AS result`,
  );
  const roomId = roomResult.rows[0].result.id;
  assert.ok(roomId, "create_room must return a room id");

  // Messages are inserted directly (no RPC function for sending).
  await db.query(
    `INSERT INTO public.messages (room_id, sender_name, sender_user_id, content, media_type)
     VALUES ($1, 'tester', $2, 'hello from empty DB', 'text')`,
    [roomId, userId],
  );

  // Verify the message landed.
  const msgs = await db.query(
    "SELECT content FROM public.messages WHERE room_id = $1 ORDER BY created_at",
    [roomId],
  );
  assert.equal(msgs.rows.length, 1, "exactly one message must exist");
  assert.equal(msgs.rows[0].content, "hello from empty DB");

  await db.query("RESET ROLE");
  await db.close();
});

test("G15: reclaim_admin and app_settings work on empty DB", async () => {
  const db = await createEmptyDbWithAllMigrations();

  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  // Create a room.
  await db.query(
    `SELECT public.create_room('g15admin', 'pass123', '${TEST_RECOVERY}', false)`,
  );

  // reclaim_admin returns text (room id, 'PENDING', or NULL).
  // Nonexistent room → NULL.
  const reclaim = await db.query(
    `SELECT public.reclaim_admin('nonexistent', '${TEST_RECOVERY}') AS result`,
  );
  assert.ok(
    reclaim.rows[0].result === null || reclaim.rows[0].result === undefined,
    "reclaim_admin on nonexistent room must return NULL",
  );

  await db.query("RESET ROLE");

  // app_settings is service_role-only (REVOKE'd from authenticated).
  // Query it as the table owner (after RESET ROLE).
  const settings = await db.query("SELECT count(*) AS n FROM public.app_settings");
  assert.ok(settings.rows[0].n >= 0, "app_settings must be queryable");

  // Key functions must exist.
  const funcs = await db.query(`
    SELECT proname FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = 'public'
    ORDER BY proname
  `);
  const funcNames = funcs.rows.map((r) => r.proname);
  for (const expected of [
    "create_room",
    "reclaim_admin",
    "update_presence",
    "get_client_ip",
    "is_private_ip",
  ]) {
    assert.ok(funcNames.includes(expected),
      `function "${expected}" must exist after all migrations`);
  }

  await db.close();
});

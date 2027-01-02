import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// I2: The alert trigger must never block a recovery.
// If the email call ever errors (pg_net off, network error), the INSERT
// into polaris_recovery_alerts must still succeed — recovery is the one
// thing that must never be blocked.
//
// These tests build a database from empty, apply all migrations, then
// call the trigger function behaviourally.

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

async function getFunctionDef(db, signature) {
  const r = await db.query("SELECT pg_get_functiondef($1::regprocedure) AS def", [signature]);
  return r.rows[0].def;
}

test("I2: send_recovery_alert_webhook wraps the call in an exception handler", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.send_recovery_alert_webhook()");
  assert.match(def, /EXCEPTION WHEN OTHERS THEN/,
    "function must have an EXCEPTION WHEN OTHERS handler");
  assert.match(def, /RAISE WARNING/,
    "function must RAISE WARNING on error (not propagate)");
  assert.match(def, /RETURN NEW/,
    "function must always RETURN NEW");
  await db.close();
});

test("I2: function refuses to send without a non-empty secret", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.send_recovery_alert_webhook()");
  assert.match(def, /v_secret.*NULL.*v_secret.*''/,
    "function must check secret is not NULL or empty");
  await db.close();
});

test("I2: function trims trailing slash from base URL", async () => {
  const db = await createDbWithAllMigrations();
  const def = await getFunctionDef(db, "public.send_recovery_alert_webhook()");
  assert.match(def, /rtrim\(v_base_url, '\/'\)/,
    "function must rtrim trailing slash from base URL");
  await db.close();
});

test("I2: migration raises NOTICE when pg_net is missing", async () => {
  const sql = await readFile(
    new URL("../supabase/migrations/20270205000000_i2_alert_trigger_safety_net.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /RAISE NOTICE.*pg_net is NOT enabled/,
    "migration must RAISE NOTICE when pg_net is missing");
});

test("I2: INSERT into polaris_recovery_alerts succeeds even when net.http_post errors", async () => {
  const db = await createDbWithAllMigrations();

  // Create a room and admin user.
  const adminId = crypto.randomUUID();
  await db.query("RESET ROLE");
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("DELETE FROM auth.current_user");
  await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [adminId]);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('i2room', 'pass', 'test-phrase-long-enough', false)");

  // Set up app_settings with a base URL and secret so the function tries
  // to call net.http_post (which does NOT exist in PGlite). The exception
  // handler must catch the "function net.http_post does not exist" error
  // and still RETURN NEW.
  await db.query("RESET ROLE");
  await db.query("INSERT INTO public.app_settings (key, value) VALUES ('supabase_functions_url', 'https://example.supabase.co/functions/v1')");
  await db.query("INSERT INTO public.app_settings (key, value) VALUES ('recovery_webhook_secret', 'test-secret')");

  // Insert an alert row. The trigger fires. net.http_post does not exist
  // in PGlite, so the inner block raises an exception. The handler catches
  // it, RAISE WARNING, and RETURN NEW. The row MUST be inserted.
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status, actor_ip)
    VALUES ('i2room', 'code', 'pending', '127.0.0.1')
  `);

  // Verify the row was kept.
  const r = await db.query("SELECT count(*) AS n FROM public.polaris_recovery_alerts WHERE room_id = 'i2room'");
  assert.equal(Number(r.rows[0].n), 1,
    "alert row must be kept even when the email call errors");

  await db.close();
});

test("I2: INSERT succeeds without app_settings (no email attempted)", async () => {
  const db = await createDbWithAllMigrations();

  const adminId = crypto.randomUUID();
  await db.query("RESET ROLE");
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("DELETE FROM auth.current_user");
  await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [adminId]);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('i2room2', 'pass', 'test-phrase-long-enough', false)");

  // No app_settings set — function should warn and RETURN NEW without
  // even trying to call net.http_post.
  await db.query("RESET ROLE");
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status, actor_ip)
    VALUES ('i2room2', 'code', 'pending', '127.0.0.1')
  `);

  const r = await db.query("SELECT count(*) AS n FROM public.polaris_recovery_alerts WHERE room_id = 'i2room2'");
  assert.equal(Number(r.rows[0].n), 1,
    "alert row must be kept when settings are missing");

  await db.close();
});

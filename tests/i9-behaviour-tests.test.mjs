import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// I9: Behaviour tests that call functions as real users (finishes H17).
// Instead of checking that a function's text contains a word, these tests
// build a database from all migrations, then call each function as the
// role that will use it and verify the behaviour.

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

async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
  await db.query("SET ROLE authenticated");
}

async function asOwner(db) {
  await db.query("RESET ROLE");
}

const RECOVERY = "test-phrase-long-enough";

// ── K2: kick_room_member works (H1 regression) ────────────────────────

test("I9/K2: admin can kick a member (as authenticated role)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, memberId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('i9k2', 'pass', '${RECOVERY}', false)`);
  const roomCode = (await db.query("SELECT room_code FROM public.rooms WHERE id = 'i9k2'")).rows[0].room_code;
  await asUser(db, memberId);
  await db.query("SELECT public.join_room($1, 'pass')", [roomCode]);
  await asUser(db, adminId);
  const r = await db.query("SELECT public.kick_room_member('i9k2', $1) AS kicked", [memberId]);
  assert.equal(r.rows[0].kicked, true, "admin must be able to kick a member");
  await db.close();
});

// ── S8: recovery_codes not readable by authenticated (H3) ─────────────

test("I9/S8: authenticated cannot SELECT polaris_recovery_codes (as role)", async () => {
  const db = await createDbWithAllMigrations();
  const r = await db.query(
    "SELECT has_table_privilege('authenticated','public.polaris_recovery_codes','SELECT') AS can_select, " +
    "has_table_privilege('authenticated','public.polaris_recovery_codes','DELETE') AS can_delete",
  );
  assert.equal(r.rows[0].can_select, false, "authenticated must NOT have SELECT (H3)");
  assert.equal(r.rows[0].can_delete, false, "authenticated must NOT have DELETE (H3)");
  await db.close();
});

// ── T1: one-step Key B replacement refused when flag ON (H2) ──────────

test("I9/T1: one-step enable_room_totp refused when enforce_totp_replacement ON (as role)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('i9t1', 'pass', '${RECOVERY}', false)`);
  // Turn ON the flag.
  await asOwner(db);
  await db.query("UPDATE public.polaris_security_flags SET enforce_totp_replacement = true");
  await asUser(db, adminId);
  // Try to enable TOTP in one step — should be refused.
  const r = await db.query(
    "SELECT public.enable_room_totp('i9t1', '0000000000000000000000000000000000000000', '000000') AS enabled",
  );
  assert.equal(r.rows[0].enabled, false, "one-step TOTP must be refused when flag ON (H2)");
  await db.close();
});

// ── T10: disable_identity_totp refused without session (H5) ──────────

test("I9/T10: disable_identity_totp refused without session when flag ON (as role)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('i9t10', 'pass', '${RECOVERY}', false)`);
  await asOwner(db);
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true");
  await asUser(db, adminId);
  // No admin session started — should be refused.
  const r = await db.query("SELECT public.disable_identity_totp('i9t10', '000000') AS disabled");
  assert.equal(r.rows[0].disabled, false, "disable_identity_totp must be refused without session (H5/T10)");
  await db.close();
});

// ── L3c: cleanup_auth_attempts not callable by anon (I6) ─────────────

test("I9/L3c: anon cannot call cleanup_auth_attempts (as role)", async () => {
  const db = await createDbWithAllMigrations();
  await db.query("RESET ROLE");
  await db.query("SET ROLE anon");
  // Try to call cleanup_auth_attempts as anon — should fail.
  try {
    await db.query("SELECT public.cleanup_auth_attempts()");
    assert.fail("anon should NOT be able to call cleanup_auth_attempts");
  } catch (e) {
    assert.ok(e.message.includes("permission denied") || e.message.includes("does not exist"),
      `anon must get permission denied, got: ${e.message}`);
  }
  await db.close();
});

// ── S8c: unban_room_member refused without session (H4) ───────────────

test("I9/S8c: unban_room_member refused without session when flag ON (as role)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, memberId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('i9s8c', 'pass', '${RECOVERY}', false)`);
  const roomCode = (await db.query("SELECT room_code FROM public.rooms WHERE id = 'i9s8c'")).rows[0].room_code;
  await asUser(db, memberId);
  await db.query("SELECT public.join_room($1, 'pass')", [roomCode]);
  await asUser(db, adminId);
  await db.query("SELECT public.kick_room_member('i9s8c', $1)", [memberId]);
  // Turn ON the session flag.
  await asOwner(db);
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true");
  await asUser(db, adminId);
  // No admin session — unban should be refused.
  const r = await db.query("SELECT public.unban_room_member('i9s8c', $1) AS unbanned", [memberId]);
  assert.equal(r.rows[0].unbanned, false, "unban must be refused without session (H4)");
  await db.close();
});

// ── I4: room_has_totp refused for authenticated (closed) ─────────────

test("I9/I4: authenticated cannot call room_has_totp (as role)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('i9totp', 'pass', '${RECOVERY}', false)`);
  // Try to call room_has_totp as authenticated — should fail.
  try {
    await db.query("SELECT public.room_has_totp('i9totp')");
    assert.fail("authenticated should NOT be able to call room_has_totp");
  } catch (e) {
    assert.ok(e.message.includes("permission denied") || e.message.includes("does not exist"),
      `authenticated must get permission denied, got: ${e.message}`);
  }
  await db.close();
});

// ── I4: admin_security_status works for admin with session ───────────

test("I9/I4: admin_security_status answers for admin (as role)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('i9sec', 'pass', '${RECOVERY}', false)`);
  await db.query("SELECT public.start_admin_session('i9sec')");
  const r = await db.query("SELECT * FROM public.admin_security_status('i9sec')");
  assert.equal(r.rows.length, 1, "admin with session should get one row");
  await db.close();
});

// ── I2: alert trigger never blocks recovery ──────────────────────────

test("I9/I2: alert row kept when email call errors (as role)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('i9alert', 'pass', '${RECOVERY}', false)`);
  await asOwner(db);
  await db.query("INSERT INTO public.app_settings (key, value) VALUES ('supabase_functions_url', 'https://example.supabase.co/functions/v1')");
  await db.query("INSERT INTO public.app_settings (key, value) VALUES ('recovery_webhook_secret', 'test-secret')");
  // Insert an alert — net.http_post doesn't exist in PGlite, so the
  // email call errors. The exception handler must catch it and keep the row.
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status, actor_ip)
    VALUES ('i9alert', 'code', 'pending', '127.0.0.1')
  `);
  const r = await db.query("SELECT count(*) AS n FROM public.polaris_recovery_alerts WHERE room_id = 'i9alert'");
  assert.equal(Number(r.rows[0].n), 1, "alert row must be kept even when email call errors (I2)");
  await db.close();
});

// ── I10: checkbox wording and PixelIcon comment ───────────────────────

test("I10: checkbox says 'Keep my account even if I am inactive'", async () => {
  const src = await readFile(new URL("../src/components/ScreenNameDialog.tsx", import.meta.url), "utf8");
  assert.match(src, /Keep my account even if I am inactive/,
    "checkbox must say 'Keep my account even if I am inactive'");
  assert.doesNotMatch(src, /don&apos;t auto-delete/,
    "checkbox must NOT say 'don't auto-delete'");
});

test("I10: PixelIcon onError removed (span doesn't fire it)", async () => {
  const src = await readFile(new URL("../src/components/PixelIcon.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /onError=\{\(\) => setFailed\(true\)\}/,
    "PixelIcon must NOT have onError on the span (it never fires)");
});

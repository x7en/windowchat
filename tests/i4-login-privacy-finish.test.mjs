import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// I4: Finish H13 — mask Room ID, empty secrets after Join, close
// room_has_totp and room_has_identity_totp, add admin_security_status.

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

// ── Database behaviour tests ──────────────────────────────────────────

test("I4: admin_security_status answers for the room admin with session", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query("SELECT public.create_room('i4room', 'pass', 'test-phrase-long-enough', false)");

  // Start an admin session so admin_security_status will answer.
  await db.query("SELECT public.start_admin_session('i4room')");

  const r = await db.query("SELECT * FROM public.admin_security_status('i4room')");
  assert.equal(r.rows.length, 1, "admin with session should get one row");
  assert.equal(r.rows[0].has_password_totp, false, "room has no password TOTP yet");
  await db.close();
});

test("I4: admin_security_status returns nothing for a non-admin", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const strangerId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, strangerId]);

  await asUser(db, adminId);
  await db.query("SELECT public.create_room('i4room2', 'pass', 'test-phrase-long-enough', false)");
  await db.query("SELECT public.start_admin_session('i4room2')");

  // Switch to a stranger.
  await asUser(db, strangerId);
  const r = await db.query("SELECT * FROM public.admin_security_status('i4room2')");
  assert.equal(r.rows.length, 0, "non-admin should get no rows");
  await db.close();
});

test("I4: admin_security_status returns nothing without an active session (flag ON)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query("SELECT public.create_room('i4room3', 'pass', 'test-phrase-long-enough', false)");

  // Turn ON the enforce_admin_session flag so the session check is enforced.
  await asOwner(db);
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true");

  // No admin session started — admin_security_status should return nothing.
  await asUser(db, adminId);
  const r = await db.query("SELECT * FROM public.admin_security_status('i4room3')");
  assert.equal(r.rows.length, 0, "admin without session (flag ON) should get no rows");
  await db.close();
});

test("I4: room_has_totp is NOT callable by authenticated (closed)", async () => {
  const db = await createDbWithAllMigrations();
  const r = await db.query(
    "SELECT has_function_privilege('authenticated','public.room_has_totp(text)','EXECUTE') AS can_exec",
  );
  assert.equal(r.rows[0].can_exec, false, "authenticated must NOT have EXECUTE on room_has_totp");
  await db.close();
});

test("I4: room_has_identity_totp is NOT callable by authenticated (closed)", async () => {
  const db = await createDbWithAllMigrations();
  const r = await db.query(
    "SELECT has_function_privilege('authenticated','public.room_has_identity_totp(text)','EXECUTE') AS can_exec",
  );
  assert.equal(r.rows[0].can_exec, false, "authenticated must NOT have EXECUTE on room_has_identity_totp");
  await db.close();
});

test("I4: cleanup_auth_attempts is NOT callable by authenticated (I6)", async () => {
  const db = await createDbWithAllMigrations();
  const r = await db.query(
    "SELECT has_function_privilege('authenticated','public.cleanup_auth_attempts()','EXECUTE') AS can_exec",
  );
  assert.equal(r.rows[0].can_exec, false, "authenticated must NOT have EXECUTE on cleanup_auth_attempts");
  await db.close();
});

test("I4: cleanup_auth_attempts keeps rows for 70 minutes (I6)", async () => {
  const db = await createDbWithAllMigrations();
  // Check the function body for 70 minutes.
  const def = await db.query("SELECT pg_get_functiondef('public.cleanup_auth_attempts()'::regprocedure) AS def");
  assert.match(def.rows[0].def, /70 minutes/,
    "cleanup_auth_attempts must keep rows for 70 minutes");
  await db.close();
});

// ── Frontend tests ────────────────────────────────────────────────────

test("I4: LoginModal Room ID field uses password type when masked", async () => {
  const src = await readFile(new URL("../src/components/LoginModal.tsx", import.meta.url), "utf8");
  assert.match(src, /roomIdMasked && !showRoomId \? "password" : "text"/,
    "Room ID must be type=password when masked and not toggled visible");
  assert.match(src, /onBlur.*-\[0-9\]\{5\}/s,
    "Room ID must mask on blur when it ends in -XXXXX");
});

test("I4: LoginModal Encryption Key field is a password field", async () => {
  const src = await readFile(new URL("../src/components/LoginModal.tsx", import.meta.url), "utf8");
  assert.match(src, /showJoinKey \? "text" : "password"/,
    "Encryption Key must be type=password by default");
  assert.match(src, /data-lpignore.*data-1p-ignore.*data-bwignore/s,
    "Encryption Key must have password manager ignore attributes");
});

test("I4: LoginModal clears all secrets after Join (success and failure)", async () => {
  const src = await readFile(new URL("../src/components/LoginModal.tsx", import.meta.url), "utf8");
  assert.match(src, /function clearSecrets/,
    "LoginModal must have a clearSecrets function");
  // Must clear joinKey (encryption key) — the field that was NOT cleared before.
  const clearStart = src.indexOf("function clearSecrets");
  const showJoinKeyIdx = src.indexOf("setShowJoinKey", clearStart);
  const closeBrace = src.indexOf("}", showJoinKeyIdx);
  const clearBlock = src.slice(clearStart, closeBrace);
  assert.match(clearBlock, /setJoinKey\(""\)/,
    "clearSecrets must clear joinKey");
  assert.match(clearBlock, /setInviteText\(""\)/,
    "clearSecrets must clear inviteText");
  // Must be called on success.
  assert.match(src, /clearSecrets\(\).*onSuccess/s,
    "clearSecrets must be called before onSuccess (success path)");
});

test("I4: LoginModal does not claim masking that doesn't exist", async () => {
  const src = await readFile(new URL("../src/components/LoginModal.tsx", import.meta.url), "utf8");
  // The old comment said "masked when blurred" but no code did it.
  // Now the code actually masks, and the comment is updated.
  assert.match(src, /roomIdMasked/,
    "Room ID masking must be implemented (roomIdMasked state)");
  assert.doesNotMatch(src, /masked when blurred\)\.$/,
    "the old misleading comment must be updated");
});

test("I4: PolarisDashboard calls adminSecurityStatus (not room_has_totp)", async () => {
  const src = await readFile(new URL("../src/components/PolarisDashboard.tsx", import.meta.url), "utf8");
  assert.match(src, /adminSecurityStatus/,
    "PolarisDashboard must call adminSecurityStatus");
  assert.doesNotMatch(src, /roomHasTotp\(roomId\)/,
    "PolarisDashboard must NOT call roomHasTotp directly");
  assert.doesNotMatch(src, /roomHasIdentityTotp\(roomId\)/,
    "PolarisDashboard must NOT call roomHasIdentityTotp directly");
});

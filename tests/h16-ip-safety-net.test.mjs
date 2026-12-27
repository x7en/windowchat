import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// H16: IP rules safety net — if too many accounts share one hash,
// skip the IP rate limit and IP ban check.

const TEST_RECOVERY = "test-phrase-long-enough";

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

async function asUser(db, userId, xff) {
  await db.query("RESET ROLE");
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
  if (xff) {
    const headerVal = JSON.stringify({ "x-forwarded-for": xff }).replace(/'/g, "''");
    await db.query(`SET request.headers = '${headerVal}'`);
  }
  await db.query("SET ROLE authenticated");
}

async function asOwner(db) {
  await db.query("RESET ROLE");
}

test("H16: check_ip_collision function exists", async () => {
  const db = await createDbWithAllMigrations();
  const r = await db.query("SELECT EXISTS(SELECT 1 FROM pg_proc WHERE proname = 'check_ip_collision') AS e");
  assert.equal(r.rows[0].e, true, "check_ip_collision function must exist");
  await db.close();
});

test("H16: join_room allows when IP is shared by 5+ accounts (safety net)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h16room', 'pass', '${TEST_RECOVERY}', false)`);
  const roomCode = (await db.query("SELECT room_code FROM public.rooms WHERE id = 'h16room'")).rows[0].room_code;

  // Create 5 users, all from the SAME IP, and have them join.
  for (let i = 0; i < 5; i++) {
    const uid = crypto.randomUUID();
    await asOwner(db);
    await db.query("INSERT INTO auth.users (id) VALUES ($1)", [uid]);
    await asUser(db, uid, "9.9.9.9, 198.51.100.9");
    await db.query("SELECT public.join_room($1, 'pass')", [roomCode]);
  }

  // Now ban one of them (by user_id, not IP — simulate account ban).
  const bannedUid = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [bannedUid]);
  await db.query("INSERT INTO public.room_bans (room_id, user_id) VALUES ('h16room', $1)", [bannedUid]);

  // A new user from the same IP should still be able to join — the IP ban
  // is skipped because 5+ accounts share the hash (safety net).
  const newUid = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [newUid]);
  await asUser(db, newUid, "9.9.9.9, 198.51.100.9");
  const r = await db.query("SELECT public.join_room($1, 'pass') AS joined", [roomCode]);
  assert.ok(r.rows[0].joined != null, "new user on shared IP must be allowed (safety net)");

  await db.close();
});

test("H16: kick_room_member skips IP ban when hash is shared by 5+ accounts", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, memberId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h16kroom', 'pass', '${TEST_RECOVERY}', false)`);
  const roomCode = (await db.query("SELECT room_code FROM public.rooms WHERE id = 'h16kroom'")).rows[0].room_code;

  // Member + 4 more users all from the same IP (5 total).
  await asUser(db, memberId, "9.9.9.9, 198.51.100.9");
  await db.query("SELECT public.join_room($1, 'pass')", [roomCode]);
  for (let i = 0; i < 4; i++) {
    const uid = crypto.randomUUID();
    await asOwner(db);
    await db.query("INSERT INTO auth.users (id) VALUES ($1)", [uid]);
    await asUser(db, uid, "9.9.9.9, 198.51.100.9");
    await db.query("SELECT public.join_room($1, 'pass')", [roomCode]);
  }

  // Admin kicks the member.
  await asUser(db, adminId);
  const r = await db.query("SELECT public.kick_room_member('h16kroom', $1) AS kicked", [memberId]);
  assert.equal(r.rows[0].kicked, true, "kick must succeed");

  // Account ban written.
  const banRow = await db.query("SELECT exists(SELECT 1 FROM public.room_bans WHERE room_id='h16kroom' AND user_id=$1) AS e", [memberId]);
  assert.equal(banRow.rows[0].e, true, "account ban must be written");

  // IP ban must NOT be written (hash is shared by 5+ accounts).
  await asOwner(db);
  const ipBan = await db.query("SELECT count(*) AS n FROM public.room_ip_bans WHERE room_id='h16kroom'");
  assert.equal(Number(ipBan.rows[0].n), 0, "IP ban must NOT be written when hash is shared");

  await db.close();
});

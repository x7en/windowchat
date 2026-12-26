import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// H5: Count and limit wrong guesses at step-up/code-checking functions.

const TEST_RECOVERY = "test-phrase-long-enough";

function computeTotp(secretHex, digits = 8) {
  const key = Buffer.from(secretHex, "hex");
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter), 0);
  const hash = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);
  const mod = digits === 5 ? 100000 : digits === 8 ? 100000000 : 10 ** digits;
  return String(binary % mod).padStart(digits, "0");
}

const SECRET_B = "3132333435363738393031323334353637383930";
const SECRET_A = "4142434445464748494a4b4c4d4e4f5051525354";
const SECRET_NEW = "6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b";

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

/** Set up a POLARIS-like admin room with Key A + Key B and an active session. */
async function setupAdminRoom(db) {
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h5room', 'pass', '${TEST_RECOVERY}', false)`);
  await asOwner(db);
  await db.query("UPDATE public.rooms SET is_site_admin = true, totp_secret = $1, identity_totp_secret = $2 WHERE id = 'h5room'", [SECRET_B, SECRET_A]);
  return adminId;
}

// ── H5: wrong guesses at begin_identity_totp_replacement are counted ──────

test("H5: 11th wrong guess at begin_identity_totp_replacement is refused without checking code", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = await setupAdminRoom(db);

  // Turn on admin session (so begin_identity has the session it needs).
  await asOwner(db);
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = false");

  await asUser(db, adminId);

  // Make 10 wrong guesses — all should return false and be logged.
  // Use SECRET_NEW (different from existing SECRET_A) so replay protection
  // doesn't block the new-code check; the current code is always wrong.
  for (let i = 0; i < 10; i++) {
    const r = await db.query(
      "SELECT public.begin_identity_totp_replacement('h5room', $1, $2, $3, NULL) AS result",
      [SECRET_NEW, computeTotp(SECRET_NEW, 5), "00000"],
    );
    assert.equal(r.rows[0].result, false, `wrong guess ${i + 1} must return false`);
  }

  // 10 attempts logged.
  await asOwner(db);
  const count = await db.query("SELECT count(*) AS n FROM public.auth_attempts WHERE method = 'stepup'");
  assert.equal(count.rows[0].n, 10, "10 wrong guesses must be logged");

  // 11th guess — must be refused WITHOUT checking the code (rate limit hit).
  // Even with the CORRECT current code, it returns false.
  await asUser(db, adminId);
  const r = await db.query(
    "SELECT public.begin_identity_totp_replacement('h5room', $1, $2, $3, NULL) AS result",
    [SECRET_NEW, computeTotp(SECRET_NEW, 5), computeTotp(SECRET_A, 5)],
  );
  assert.equal(r.rows[0].result, false, "11th guess must be refused (rate limit)");

  // Still only 10 logged (the 11th didn't check the code, so no new row).
  await asOwner(db);
  const count2 = await db.query("SELECT count(*) AS n FROM public.auth_attempts WHERE method = 'stepup'");
  assert.equal(count2.rows[0].n, 10, "11th guess must not add a new row (no code check)");

  await db.close();
});

// ── H5: right code does not count toward the limit ────────────────────────

test("H5: right code at record_step_up does not count toward the limit", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = await setupAdminRoom(db);

  await asOwner(db);
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = false, enforce_step_up = false");

  // Start a session (switches OFF, so no code needed to start).
  await asUser(db, adminId);
  const sess = await db.query("SELECT public.start_admin_session('h5room') AS sid");
  const sessionId = sess.rows[0].sid;

  // Record a correct step-up — should NOT log to auth_attempts.
  const code = computeTotp(SECRET_B, 8);
  const r = await db.query("SELECT public.record_step_up($1, 'sensitive', $2) AS result", [sessionId, code]);
  assert.equal(r.rows[0].result, true, "correct step-up must succeed");

  await asOwner(db);
  const count = await db.query("SELECT count(*) AS n FROM public.auth_attempts WHERE method = 'stepup'");
  assert.equal(count.rows[0].n, 0, "correct code must not be logged");

  await db.close();
});

// ── H5: disable_identity_totp needs a session when switch is ON ───────────

test("H5: disable_identity_totp refused without session when switch ON (T10)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = await setupAdminRoom(db);

  // Turn ON admin session + step-up.
  await asOwner(db);
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");

  // Without a session, disable must fail even with the correct code.
  await asUser(db, adminId);
  const code = computeTotp(SECRET_A, 5);
  const r = await db.query("SELECT public.disable_identity_totp('h5room', $1) AS result", [code]);
  assert.equal(r.rows[0].result, false, "disable_identity_totp must be refused without a session");

  // Identity secret must be unchanged.
  await asOwner(db);
  const secret = await db.query("SELECT identity_totp_secret FROM public.rooms WHERE id = 'h5room'");
  assert.equal(secret.rows[0].identity_totp_secret, SECRET_A, "identity secret must be unchanged");

  await db.close();
});

// ── H5: cleanup_auth_attempts not callable by anon ────────────────────────

test("H5: anon cannot call cleanup_auth_attempts (L3c)", async () => {
  const db = await createDbWithAllMigrations();

  await asOwner(db);
  await db.query("SET ROLE anon");
  let allowed = true;
  try {
    await db.query("SELECT public.cleanup_auth_attempts()");
  } catch {
    allowed = false;
  }
  assert.equal(allowed, false, "anon must NOT be able to call cleanup_auth_attempts");

  await db.close();
});

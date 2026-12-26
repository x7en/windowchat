import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdir, readFile } from "node:fs/promises";

// H1-H4: Round 4 regression fixes.
// Tests run as REAL roles (anon / authenticated), like a browser would,
// to catch the regressions the review found.

const TEST_RECOVERY = "test-phrase-long-enough";

/** TOTP code generator (same algorithm as the DB function). */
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
const SECRET_ATTACKER = "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a";

/** Build a DB from empty, applying ALL migrations including H1-H4. */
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

/** Switch to a user as authenticated role. Must RESET ROLE first. */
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

/** Switch to owner (no role). */
async function asOwner(db) {
  await db.query("RESET ROLE");
}

// ── H1: kick_room_member no longer crashes on join_ip ─────────────────────

test("H1: kick_room_member works (no join_ip crash), writes account + IP ban", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, memberId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h1room', 'pass', '${TEST_RECOVERY}', false)`);
  const roomCode = (await db.query("SELECT room_code FROM public.rooms WHERE id = 'h1room'")).rows[0].room_code;

  // Member joins from a network.
  await asUser(db, memberId, "9.9.9.9, 198.51.100.9");
  await db.query("SELECT public.join_room($1, 'pass')", [roomCode]);

  // Admin kicks — must NOT crash.
  await asUser(db, adminId);
  const result = await db.query("SELECT public.kick_room_member('h1room', $1) AS kicked", [memberId]);
  assert.equal(result.rows[0].kicked, true, "kick must succeed (not crash)");

  // Member is gone.
  const stillMember = await db.query("SELECT exists(SELECT 1 FROM public.room_members WHERE room_id='h1room' AND user_id=$1) AS e", [memberId]);
  assert.equal(stillMember.rows[0].e, false, "kicked member must be removed");

  // Account ban written.
  const banRow = await db.query("SELECT exists(SELECT 1 FROM public.room_bans WHERE room_id='h1room' AND user_id=$1) AS e", [memberId]);
  assert.equal(banRow.rows[0].e, true, "account ban must be written");

  // IP ban written with ~7 day expiry (read as owner — table is service_role only).
  await asOwner(db);
  const ipBan = await db.query("SELECT expires_at - now() AS duration FROM public.room_ip_bans WHERE room_id='h1room' LIMIT 1");
  assert.ok(ipBan.rows.length === 1, "IP ban row must exist");
  const days = parseFloat(ipBan.rows[0].duration);
  assert.ok(days >= 6 && days <= 8, `IP ban must expire in ~7 days, got ${days}`);

  await db.close();
});

test("H1: new account on banned network refused; different network allowed", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const strangerId = crypto.randomUUID();
  const stranger2Id = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2), ($3), ($4)", [adminId, memberId, strangerId, stranger2Id]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h1broom', 'pass', '${TEST_RECOVERY}', false)`);
  const roomCode = (await db.query("SELECT room_code FROM public.rooms WHERE id = 'h1broom'")).rows[0].room_code;

  // Member joins from network A.
  await asUser(db, memberId, "9.9.9.9, 198.51.100.9");
  await db.query("SELECT public.join_room($1, 'pass')", [roomCode]);

  // Admin kicks.
  await asUser(db, adminId);
  await db.query("SELECT public.kick_room_member('h1broom', $1)", [memberId]);

  // New account from the SAME network → refused (returns false or null).
  await asUser(db, strangerId, "9.9.9.9, 198.51.100.9");
  const r = await db.query("SELECT public.join_room($1, 'pass') AS joined", [roomCode]);
  assert.notEqual(r.rows[0].joined, true, "new account on banned network must be refused");

  // New account from a DIFFERENT network → allowed.
  await asUser(db, stranger2Id, "5.5.5.5, 198.51.100.5");
  const r2 = await db.query("SELECT public.join_room($1, 'pass') AS joined", [roomCode]);
  assert.ok(r2.rows[0].joined != null, "new account on different network must be allowed");

  await db.close();
});

// ── H2: enable_room_totp refuses one-step swap when switch is ON ───────────

test("H2: one-step Key B replacement refused when enforce_totp_replacement is ON", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h2room', 'pass', '${TEST_RECOVERY}', false)`);
  // Set an existing Key B secret + turn switch ON (as owner).
  await asOwner(db);
  await db.query("UPDATE public.rooms SET totp_secret = $1 WHERE id = 'h2room'", [SECRET_B]);
  await db.query("UPDATE public.polaris_security_flags SET enforce_totp_replacement = true, enforce_admin_session = false");

  // Try one-step swap with attacker's secret + valid code for attacker's secret.
  await asUser(db, adminId);
  const code = computeTotp(SECRET_ATTACKER, 8);
  const result = await db.query(
    "SELECT public.enable_room_totp('h2room', $1, $2) AS result",
    [SECRET_ATTACKER, code],
  );
  assert.equal(result.rows[0].result, false, "one-step swap must be refused when switch is ON");

  // Secret must be unchanged (read as owner — totp_secret is revoked from authenticated).
  await asOwner(db);
  const secret = await db.query("SELECT totp_secret FROM public.rooms WHERE id = 'h2room'");
  assert.equal(secret.rows[0].totp_secret, SECRET_B, "secret must be unchanged");

  await db.close();
});

test("H2: one-step Key B replacement works when switch OFF (first setup)", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h2croom', 'pass', '${TEST_RECOVERY}', false)`);

  // No existing secret, switch OFF — first setup must work.
  const code = computeTotp(SECRET_B, 8);
  const result = await db.query(
    "SELECT public.enable_room_totp('h2croom', $1, $2) AS result",
    [SECRET_B, code],
  );
  assert.equal(result.rows[0].result, true, "first setup must work with switch OFF");

  await db.close();
});

// ── H3: recovery codes table not readable/deletable by browser ────────────

test("H3: authenticated cannot SELECT or DELETE polaris_recovery_codes", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await asUser(db, adminId);

  const canSelect = await db.query(
    "SELECT has_table_privilege('authenticated','public.polaris_recovery_codes','SELECT') AS can",
  );
  assert.equal(canSelect.rows[0].can, false, "authenticated must NOT have SELECT on recovery codes");

  const canDelete = await db.query(
    "SELECT has_table_privilege('authenticated','public.polaris_recovery_codes','DELETE') AS can",
  );
  assert.equal(canDelete.rows[0].can, false, "authenticated must NOT have DELETE on recovery codes");

  await db.close();
});

// ── H4: unban_room_member has session + step-up guard ─────────────────────

test("H4: unban_room_member refused without session when switches ON", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, memberId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h4room', 'pass', '${TEST_RECOVERY}', false)`);

  // Insert a ban row directly (as owner).
  await asOwner(db);
  await db.query("INSERT INTO public.room_bans (room_id, user_id) VALUES ('h4room', $1)", [memberId]);
  // Turn switches ON.
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");

  // Without a session, unban must fail.
  await asUser(db, adminId);
  const result = await db.query("SELECT public.unban_room_member('h4room', $1) AS result", [memberId]);
  assert.equal(result.rows[0].result, false, "unban must be refused without a session");

  // Ban still exists.
  const banExists = await db.query("SELECT exists(SELECT 1 FROM public.room_bans WHERE room_id='h4room' AND user_id=$1) AS e", [memberId]);
  assert.equal(banExists.rows[0].e, true, "ban must still exist after refused unban");

  await db.close();
});

test("H4: unban_room_member works when switches OFF", async () => {
  const db = await createDbWithAllMigrations();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await asOwner(db);
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, memberId]);
  await asUser(db, adminId);
  await db.query(`SELECT public.create_room('h4broom', 'pass', '${TEST_RECOVERY}', false)`);

  // Insert a ban row directly (as owner).
  await asOwner(db);
  await db.query("INSERT INTO public.room_bans (room_id, user_id) VALUES ('h4broom', $1)", [memberId]);

  // Switches OFF — unban must work.
  await asUser(db, adminId);
  const result = await db.query("SELECT public.unban_room_member('h4broom', $1) AS result", [memberId]);
  assert.equal(result.rows[0].result, true, "unban must work when switches OFF");

  // Ban gone.
  const banExists = await db.query("SELECT exists(SELECT 1 FROM public.room_bans WHERE room_id='h4broom' AND user_id=$1) AS e", [memberId]);
  assert.equal(banExists.rows[0].e, false, "ban must be gone after successful unban");

  await db.close();
});

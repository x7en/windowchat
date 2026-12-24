import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFile } from "node:fs/promises";

// ── TOTP computation (reference, matching the SQL functions) ────────

function computeIdentityTotp(secretHex, stepOffset = 0) {
  const key = Buffer.from(secretHex, "hex");
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter), 0);
  const hash = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);
  return String(binary % 100000).padStart(5, "0");
}

// ── Database setup: baseline + the E1/E2 guard rail migration ───────

async function createGuardRailDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA extensions;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE TABLE auth.current_user (id uuid);
    CREATE FUNCTION auth.uid() RETURNS uuid
      LANGUAGE sql STABLE AS $$ SELECT id FROM auth.current_user LIMIT 1 $$;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean NOT NULL DEFAULT false, file_size_limit bigint);
    CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL REFERENCES storage.buckets(id), name text NOT NULL, owner_id text, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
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

  const baseline = await readFile(
    new URL("../supabase/migrations/20270106000000_baseline_schema.sql", import.meta.url),
    "utf8",
  );
  await db.exec(baseline);

  // Load the guard rail migration (E1 + E2).
  const guardRails = await readFile(
    new URL("../supabase/migrations/20270117000000_room_code_guard_rails.sql", import.meta.url),
    "utf8",
  );
  await db.exec(guardRails);

  return db;
}

async function setCurrentUser(db, userId) {
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
}

async function one(db, sql, params) {
  return ((await db.query(sql, params)).rows)[0] ?? {};
}

// ════════════════════════════════════════════════════════════════════════════
// E1 tests: room code with Key A requires the identity suffix
// ════════════════════════════════════════════════════════════════════════════

test("E1: joining a Key A room by room code WITHOUT suffix is refused", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  const joinerId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [joinerId]);

  // Admin creates a room with a password.
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('keya-room', 'room-pass', 'recovery-phrase', false) as result",
  );
  const roomCode = rows[0].result.room_code;

  // Enable Key A (identity_totp) on the room.
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeIdentityTotp(secretHex);
  await db.query("SELECT public.enable_identity_totp('keya-room', $1, $2)", [secretHex, code]);
  await db.query("RESET ROLE");

  // Joiner tries to join by room code WITHOUT the suffix.
  await setCurrentUser(db, joinerId);
  await db.query("SET ROLE authenticated");
  const { rows: joinRows } = await db.query(
    "SELECT public.join_room($1, $2) as result",
    [roomCode, "room-pass"],
  );
  assert.equal(joinRows[0].result, null, "Join by room code without suffix must be refused for Key A rooms");
  await db.query("RESET ROLE");
  await db.close();
});

test("E1: joining a Key A room by room code WITH valid suffix is accepted", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  const joinerId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [joinerId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('keya-room2', 'room-pass', 'recovery-phrase', false) as result",
  );
  const roomCode = rows[0].result.room_code;

  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeIdentityTotp(secretHex);
  await db.query("SELECT public.enable_identity_totp('keya-room2', $1, $2)", [secretHex, code]);
  await db.query("RESET ROLE");

  // Joiner joins with room code + valid suffix.
  await setCurrentUser(db, joinerId);
  await db.query("SET ROLE authenticated");
  const suffix = computeIdentityTotp(secretHex);
  const input = `${roomCode}-${suffix}`;
  const { rows: joinRows } = await db.query(
    "SELECT public.join_room($1, $2) as result",
    [input, "room-pass"],
  );
  assert.equal(joinRows[0].result, "keya-room2", "Join by room code with valid suffix must succeed");
  await db.query("RESET ROLE");
  await db.close();
});

test("E1: joining an ordinary room (no Key A) by room code is accepted as before", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  const joinerId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [joinerId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('plain-room', 'room-pass', 'recovery-phrase', false) as result",
  );
  const roomCode = rows[0].result.room_code;
  await db.query("RESET ROLE");

  // No Key A enabled — ordinary room.
  await setCurrentUser(db, joinerId);
  await db.query("SET ROLE authenticated");
  const { rows: joinRows } = await db.query(
    "SELECT public.join_room($1, $2) as result",
    [roomCode, "room-pass"],
  );
  assert.equal(joinRows[0].result, "plain-room", "Join by room code for ordinary room must succeed");
  await db.query("RESET ROLE");
  await db.close();
});

test("E1: room_has_identity_totp accepts a room code with suffix", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('totp-room', 'pass', 'recovery', false) as result",
  );
  const roomCode = rows[0].result.room_code;

  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeIdentityTotp(secretHex);
  await db.query("SELECT public.enable_identity_totp('totp-room', $1, $2)", [secretHex, code]);

  // With suffix: should still detect Key A.
  const suffix = computeIdentityTotp(secretHex);
  const { rows: withSuffix } = await db.query(
    "SELECT public.room_has_identity_totp($1) as has_keya",
    [`${roomCode}-${suffix}`],
  );
  assert.equal(withSuffix[0].has_keya, true, "room_has_identity_totp should detect Key A with suffix");

  // Without suffix: should also detect Key A.
  const { rows: noSuffix } = await db.query(
    "SELECT public.room_has_identity_totp($1) as has_keya",
    [roomCode],
  );
  assert.equal(noSuffix[0].has_keya, true, "room_has_identity_totp should detect Key A without suffix");

  await db.query("RESET ROLE");
  await db.close();
});

// ════════════════════════════════════════════════════════════════════════════
// E2 tests: verify_room_password is closed to strangers
// ════════════════════════════════════════════════════════════════════════════

test("E2: verify_room_password returns false when not authenticated (no auth.uid)", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('pw-room', 'secret-pass', 'recovery', false) as result",
  );
  const roomCode = rows[0].result.room_code;
  await db.query("RESET ROLE");

  // No current user — simulates signed-out visitor.
  await setCurrentUser(db, null);
  await db.query("SET ROLE authenticated");
  const { rows: checkRows } = await db.query(
    "SELECT public.verify_room_password($1, $2) as ok",
    [roomCode, "secret-pass"],
  );
  assert.equal(checkRows[0].ok, false, "verify_room_password must return false when not authenticated");
  await db.query("RESET ROLE");
  await db.close();
});

test("E2: verify_room_password returns false for a non-member", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  const strangerId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [strangerId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('private-room', 'secret-pass', 'recovery', false) as result",
  );
  const roomCode = rows[0].result.room_code;
  await db.query("RESET ROLE");

  // Stranger is authenticated but NOT a member of the room.
  await setCurrentUser(db, strangerId);
  await db.query("SET ROLE authenticated");
  const { rows: checkRows } = await db.query(
    "SELECT public.verify_room_password($1, $2) as ok",
    [roomCode, "secret-pass"],
  );
  assert.equal(checkRows[0].ok, false, "verify_room_password must return false for non-members");
  await db.query("RESET ROLE");
  await db.close();
});

test("E2: verify_room_password returns true for a member with the correct password", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('member-room', 'secret-pass', 'recovery', false) as result",
  );
  const roomCode = rows[0].result.room_code;
  // Admin is automatically a member (create_room adds them).
  const { rows: checkRows } = await db.query(
    "SELECT public.verify_room_password($1, $2) as ok",
    [roomCode, "secret-pass"],
  );
  assert.equal(checkRows[0].ok, true, "verify_room_password must return true for a member with correct password");
  await db.query("RESET ROLE");
  await db.close();
});

test("E2: verify_room_password returns false for a member with wrong password", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('wrong-pw-room', 'secret-pass', 'recovery', false) as result",
  );
  const roomCode = rows[0].result.room_code;
  const { rows: checkRows } = await db.query(
    "SELECT public.verify_room_password($1, $2) as ok",
    [roomCode, "wrong-password"],
  );
  assert.equal(checkRows[0].ok, false, "verify_room_password must return false for wrong password");
  await db.query("RESET ROLE");
  await db.close();
});

test("E2: after 10 wrong tries, verify_room_password refuses even the right password", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('rate-limit-room', 'secret-pass', 'recovery', false) as result",
  );
  const roomCode = rows[0].result.room_code;

  // Make 10 wrong attempts.
  for (let i = 0; i < 10; i++) {
    await db.query("SELECT public.verify_room_password($1, $2)", [roomCode, `wrong-${i}`]);
  }

  // Now try the correct password — should be refused.
  const { rows: checkRows } = await db.query(
    "SELECT public.verify_room_password($1, $2) as ok",
    [roomCode, "secret-pass"],
  );
  assert.equal(checkRows[0].ok, false, "After 10 wrong tries, the right password must be refused");
  await db.query("RESET ROLE");
  await db.close();
});

test("E2: verify_room_password returns false for an unknown room", async () => {
  const db = await createGuardRailDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows: checkRows } = await db.query(
    "SELECT public.verify_room_password('NONEXISTENT', 'any-password') as ok",
  );
  assert.equal(checkRows[0].ok, false, "verify_room_password must return false for unknown room");
  await db.query("RESET ROLE");
  await db.close();
});

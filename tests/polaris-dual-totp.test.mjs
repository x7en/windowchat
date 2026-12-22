import assert from "node:assert/strict";
import { test } from "node:test";

import crypto from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

import { readFile } from "node:fs/promises";

// ── TOTP computation in Node.js (reference implementation) ──────────

// 8-digit TOTP (for password TOTP — Key B)
function computeTotp(secretHex, stepOffset = 0) {
  const key = Buffer.from(secretHex, "hex");
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigInt64BE(BigInt(counter), 0);
  const hash = crypto.createHmac("sha1", key).update(counterBuffer).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);
  return String(binary % 100000000).padStart(8, "0");
}

// 5-digit TOTP (for dynamic room identity — Key A)
function computeIdentityTotp(secretHex, stepOffset = 0) {
  const key = Buffer.from(secretHex, "hex");
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigInt64BE(BigInt(counter), 0);
  const hash = crypto.createHmac("sha1", key).update(counterBuffer).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);
  return String(binary % 100000).padStart(5, "0");
}

// ── Database setup (mirrors the TOTP test's createTotpDb) ───────────

async function createPolarisDb() {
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

  // B-4: Load the squashed baseline migration (replaces 25 individual files).
  // The baseline already handles freshness-check removal, the security_hardening
  // skip (nested $$ — PGlite-incompatible; re-issued via batch6), and the
  // rls_auto_enable event trigger captured from the live schema.
  const sql = await readFile(
    new URL("../supabase/migrations/20270106000000_baseline_schema.sql", import.meta.url),
    "utf8",
  );
  await db.exec(sql);

  return db;
}

async function setCurrentUser(db, userId) {
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
}

async function one(db, sql, params) {
  const result = (await db.query(sql, params)).rows;
  return result[0] ?? {};
}

// ── Tests ───────────────────────────────────────────────────────────

test("verify_identity_totp matches the Node.js 5-digit TOTP computation", async () => {
  const db = await createPolarisDb();
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeIdentityTotp(secretHex);

  const { rows } = await db.query(
    "SELECT public.verify_identity_totp($1, $2) as ok",
    [secretHex, code],
  );
  assert.equal(rows[0].ok, true, "SQL 5-digit TOTP should match Node.js computation");
});

test("verify_identity_totp rejects a wrong 5-digit code", async () => {
  const db = await createPolarisDb();
  const secretHex = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.verify_identity_totp($1, $2) as ok",
    [secretHex, "00000"],
  );
  assert.ok(!rows[0].ok, "Random code should not match");
});

test("verify_identity_totp rejects null secret or code", async () => {
  const db = await createPolarisDb();
  const { rows: r1 } = await db.query(
    "SELECT public.verify_identity_totp(NULL, '12345') as ok",
  );
  assert.equal(r1[0].ok, false);

  const secretHex = crypto.randomBytes(20).toString("hex");
  const { rows: r2 } = await db.query(
    "SELECT public.verify_identity_totp($1, NULL) as ok",
    [secretHex],
  );
  assert.equal(r2[0].ok, false);
});

test("verify_identity_totp accepts ±1 step for clock drift", async () => {
  const db = await createPolarisDb();
  const secretHex = crypto.randomBytes(20).toString("hex");
  // Use the -1 step code — should still verify
  const code = computeIdentityTotp(secretHex, -1);
  const { rows } = await db.query(
    "SELECT public.verify_identity_totp($1, $2) as ok",
    [secretHex, code],
  );
  assert.equal(rows[0].ok, true, "±1 drift window should accept the code");
});

test("enable_identity_totp stores the secret after code verification", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('polaris', 'pass123', 'recovery-pass', true, NULL::text)");
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeIdentityTotp(secretHex);

  const { rows } = await db.query(
    "SELECT public.enable_identity_totp('polaris', $1, $2) as ok",
    [secretHex, code],
  );
  assert.equal(rows[0].ok, true, "enable_identity_totp should return true with a valid code");

  const { rows: check } = await db.query(
    "SELECT public.room_has_identity_totp('polaris') as ok",
  );
  assert.equal(check[0].ok, true, "room_has_identity_totp should return true after enabling");

  await db.query("RESET ROLE");
});

test("enable_identity_totp rejects a wrong code", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('badcode', 'pass123', 'recovery-pass', true, NULL::text)");
  const secretHex = crypto.randomBytes(20).toString("hex");

  const { rows } = await db.query(
    "SELECT public.enable_identity_totp('badcode', $1, '00000') as ok",
    [secretHex],
  );
  assert.equal(rows[0].ok, false, "enable_identity_totp should reject a wrong code");

  await db.query("RESET ROLE");
});

test("a non-admin cannot enable identity TOTP", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, otherId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('admin-only', 'pass123', 'recovery-pass', true, NULL::text)");
  await db.query("RESET ROLE");

  await setCurrentUser(db, otherId);
  await db.query("SET ROLE authenticated");
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeIdentityTotp(secretHex);
  const { rows } = await db.query(
    "SELECT public.enable_identity_totp('admin-only', $1, $2) as ok",
    [secretHex, code],
  );
  assert.equal(rows[0].ok, false, "Non-admin should not be able to enable identity TOTP");
  await db.query("RESET ROLE");
});

test("disable_identity_totp removes the secret after code verification", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('reset-room', 'pass123', 'recovery-pass', true, NULL::text)");
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeIdentityTotp(secretHex);
  await db.query("SELECT public.enable_identity_totp('reset-room', $1, $2)", [secretHex, code]);

  const code2 = computeIdentityTotp(secretHex);
  const { rows } = await db.query(
    "SELECT public.disable_identity_totp('reset-room', $1) as ok",
    [code2],
  );
  assert.equal(rows[0].ok, true, "disable_identity_totp should return true with a valid code");

  const { rows: check } = await db.query(
    "SELECT public.room_has_identity_totp('reset-room') as ok",
  );
  assert.equal(check[0].ok, false, "room_has_identity_totp should return false after disabling");

  await db.query("RESET ROLE");
});

test("join_room with identity TOTP requires the 5-digit suffix", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, userId]);

  // Admin creates room and enables identity TOTP
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('polaris', 'pass123', 'recovery-pass', true, NULL::text)");
  const idSecret = crypto.randomBytes(20).toString("hex");
  const idCode = computeIdentityTotp(idSecret);
  await db.query("SELECT public.enable_identity_totp('polaris', $1, $2)", [idSecret, idCode]);
  await db.query("RESET ROLE");

  // User tries to join with just "polaris" (no suffix) — should fail
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
  const { rows: noSuffix } = await db.query(
    "SELECT public.join_room('polaris', 'pass123', NULL) as ok",
  );
  assert.equal(noSuffix[0].ok, null, "join_room without suffix should return null");

  // User joins with "polaris-XXXXXXXX" — should succeed and return "polaris"
  const suffix = computeIdentityTotp(idSecret);
  const { rows: withSuffix } = await db.query(
    "SELECT public.join_room($1, 'pass123', NULL) as ok",
    [`polaris-${suffix}`],
  );
  assert.equal(
    withSuffix[0].ok,
    "polaris",
    "join_room with valid suffix should return the base room ID",
  );

  await db.query("RESET ROLE");
});

test("join_room with identity TOTP rejects a wrong suffix", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, userId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('guarded', 'pass123', 'recovery-pass', true, NULL::text)");
  const idSecret = crypto.randomBytes(20).toString("hex");
  const idCode = computeIdentityTotp(idSecret);
  await db.query("SELECT public.enable_identity_totp('guarded', $1, $2)", [idSecret, idCode]);
  await db.query("RESET ROLE");

  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
  // Wrong suffix (8 zeros)
  const { rows } = await db.query(
    "SELECT public.join_room($1, 'pass123', NULL) as ok",
    ["guarded-00000"],
  );
  assert.equal(rows[0].ok, null, "join_room with wrong suffix should return null");

  await db.query("RESET ROLE");
});

test("join_room with BOTH identity TOTP and password TOTP requires both", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, userId]);

  // Admin creates room, enables BOTH identity TOTP and password TOTP
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('dual', 'pass123', 'recovery-pass', true, NULL::text)");

  const idSecret = crypto.randomBytes(20).toString("hex");
  const idCode = computeIdentityTotp(idSecret);
  await db.query("SELECT public.enable_identity_totp('dual', $1, $2)", [idSecret, idCode]);

  const pwSecret = crypto.randomBytes(20).toString("hex");
  const pwCode = computeTotp(pwSecret);
  await db.query("SELECT public.enable_room_totp('dual', $1, $2)", [pwSecret, pwCode]);
  await db.query("RESET ROLE");

  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");

  const suffix = computeIdentityTotp(idSecret);
  const pwOtp = computeTotp(pwSecret);

  // Missing password TOTP code — should fail
  const { rows: noPw } = await db.query(
    "SELECT public.join_room($1, 'pass123', NULL) as ok",
    [`dual-${suffix}`],
  );
  assert.equal(noPw[0].ok, null, "join_room without password TOTP should fail");

  // Missing identity suffix — should fail
  const { rows: noId } = await db.query(
    "SELECT public.join_room('dual', 'pass123', $1) as ok",
    [pwOtp],
  );
  assert.equal(noId[0].ok, null, "join_room without identity suffix should fail");

  // Both provided — should succeed.
  // B-4: Use +1 step offset for the identity suffix because step 1 above
  // already verified the identity TOTP at the current step, which triggered
  // batch7's replay protection (last_identity_step). The +1 offset produces
  // a code for the next step, which the SQL function accepts (it tries ±1
  // step) and isn't blocked by replay. Password TOTP wasn't verified in
  // step 1 (code was NULL), so last_totp_step is still NULL — no offset
  // needed there.
  const suffixNext = computeIdentityTotp(idSecret, 1);
  const { rows: both } = await db.query(
    "SELECT public.join_room($1, 'pass123', $2) as ok",
    [`dual-${suffixNext}`, pwOtp],
  );
  assert.equal(both[0].ok, "dual", "join_room with both should return the base room ID");

  await db.query("RESET ROLE");
});

test("reclaim_admin bypasses BOTH TOTP mechanisms (recovery safety valve)", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const recoveryId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, recoveryId]);

  // Admin creates room with recovery phrase, enables BOTH TOTP
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('locked', 'pass123', 'my-recovery-phrase', true, NULL::text)");

  const idSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_identity_totp('locked', $1, $2)",
    [idSecret, computeIdentityTotp(idSecret)]);

  const pwSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('locked', $1, $2)",
    [pwSecret, computeTotp(pwSecret)]);
  await db.query("RESET ROLE");

  // A different user reclaims admin with ONLY the recovery phrase — no TOTP
  await setCurrentUser(db, recoveryId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.reclaim_admin('locked', 'my-recovery-phrase', NULL) as ok",
  );
  assert.equal(
    rows[0].ok,
    "locked",
    "reclaim_admin should return the room ID without TOTP codes",
  );

  // Verify the new admin is now a member
  const { rows: member } = await db.query(
    "SELECT public.is_room_member('locked') as ok",
  );
  assert.equal(member[0].ok, true, "New admin should be a room member after reclaim");

  await db.query("RESET ROLE");
});

test("reclaim_admin also works with the 5-digit suffix stripped", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const recoveryId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, recoveryId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('suffix-test', 'pass', 'recover-me', true, NULL::text)");
  const idSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_identity_totp('suffix-test', $1, $2)",
    [idSecret, computeIdentityTotp(idSecret)]);
  await db.query("RESET ROLE");

  // Reclaim using the room name WITH a suffix — should strip it and find the base
  await setCurrentUser(db, recoveryId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.reclaim_admin($1, 'recover-me', NULL) as ok",
    ["suffix-test-12345"],
  );
  assert.equal(rows[0].ok, "suffix-test", "reclaim_admin should strip the suffix and return the base ID");
  await db.query("RESET ROLE");
});

test("room_has_identity_totp accepts both base name and name with suffix", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('checkroom', 'pass', 'recovery-pass', true, NULL::text)");
  const idSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_identity_totp('checkroom', $1, $2)",
    [idSecret, computeIdentityTotp(idSecret)]);

  // Check with base name
  const { rows: base } = await db.query(
    "SELECT public.room_has_identity_totp('checkroom') as ok",
  );
  assert.equal(base[0].ok, true, "room_has_identity_totp should accept the base name");

  // Check with suffix
  const suffix = computeIdentityTotp(idSecret);
  const { rows: suff } = await db.query(
    "SELECT public.room_has_identity_totp($1) as ok",
    [`checkroom-${suffix}`],
  );
  assert.equal(suff[0].ok, true, "room_has_identity_totp should accept name with suffix");

  // Check a room that doesn't have identity TOTP
  await db.query("SELECT public.create_room('plain', 'pass', 'recovery-pass', true, NULL::text)");
  const { rows: plain } = await db.query(
    "SELECT public.room_has_identity_totp('plain') as ok",
  );
  assert.equal(plain[0].ok, false, "room_has_identity_totp should return false for a plain room");

  await db.query("RESET ROLE");
});

test("room_has_totp (password) handles base + suffix for identity rooms", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('dualcheck', 'pass', 'recovery-pass', true, NULL::text)");

  // Enable both identity and password TOTP
  const idSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_identity_totp('dualcheck', $1, $2)",
    [idSecret, computeIdentityTotp(idSecret)]);

  const pwSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('dualcheck', $1, $2)",
    [pwSecret, computeTotp(pwSecret)]);

  // room_has_totp with suffix should find the password TOTP on the base
  const suffix = computeIdentityTotp(idSecret);
  const { rows } = await db.query(
    "SELECT public.room_has_totp($1) as ok",
    [`dualcheck-${suffix}`],
  );
  assert.equal(rows[0].ok, true, "room_has_totp should find password TOTP via base+suffix");

  await db.query("RESET ROLE");
});

test("join_room backward compatible: regular rooms without identity TOTP still work", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, userId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('regular-room', 'secret', 'recovery-pass', true, NULL::text)");
  await db.query("RESET ROLE");

  // Regular join — should return the room ID
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
  const { rows: ok } = await db.query(
    "SELECT public.join_room('regular-room', 'secret', NULL) as ok",
  );
  assert.equal(ok[0].ok, "regular-room", "Regular join should return the room ID");

  // Wrong password — should return null
  const { rows: bad } = await db.query(
    "SELECT public.join_room('regular-room', 'wrong', NULL) as ok",
  );
  assert.equal(bad[0].ok, null, "Wrong password should return null");

  await db.query("RESET ROLE");
});

test("join_room rate-limits after 10 failed identity suffix attempts", async () => {
  const db = await createPolarisDb();
  const adminId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, userId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('ratelimit', 'pass', 'recovery-pass', true, NULL::text)");
  const idSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_identity_totp('ratelimit', $1, $2)",
    [idSecret, computeIdentityTotp(idSecret)]);
  await db.query("RESET ROLE");

  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");

  // Make 10 failed attempts with wrong suffixes
  for (let i = 0; i < 10; i++) {
    await db.query(
      "SELECT public.join_room($1, 'pass', NULL) as ok",
      [`ratelimit-${String(i).padStart(5, "0")}`],
    );
  }

  // 11th attempt with the CORRECT suffix should be rate-limited
  const suffix = computeIdentityTotp(idSecret);
  const { rows: blocked } = await db.query(
    "SELECT public.join_room($1, 'pass', NULL) as ok",
    [`ratelimit-${suffix}`],
  );
  assert.equal(blocked[0].ok, null, "Should be rate-limited after 10 failures even with correct suffix");

  await db.query("RESET ROLE");
});

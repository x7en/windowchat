import assert from "node:assert/strict";
import { test } from "node:test";

import crypto from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

import { readFile } from "node:fs/promises";

import { hexToBase32 } from "../src/lib/totp.ts";

// ── TOTP computation in Node.js (reference implementation) ──────────
// Password TOTP (Key B) — 8 digits after the digit swap migration.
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

async function createTotpDb() {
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
    GRANT SELECT ON storage.buckets TO authenticated;
    GRANT SELECT, INSERT ON storage.objects TO authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid(), storage.foldername(text) TO authenticated, service_role;
  `);
  const migrationSql = await readFile(
    new URL("../supabase/migrations/20261212000000_windowchat.sql", import.meta.url),
    "utf8",
  );
  // Skip the freshness check that blocks non-empty databases.
  const cleanedSql = migrationSql.replace(/DO \$\$.*?RAISE EXCEPTION.*?\$\$;/s, "");
  await db.exec(cleanedSql);

  // Run the bans migration
  const bansSql = await readFile(
    new URL("../supabase/migrations/20261216000000_room_bans_and_kick_update.sql", import.meta.url),
    "utf8",
  );
  await db.exec(bansSql);

  // Run the rate limiter fix migration
  const rateSql = await readFile(
    new URL("../supabase/migrations/20261213000000_rate_limiter_fix.sql", import.meta.url),
    "utf8",
  );
  await db.exec(rateSql);

  // Run the TOTP migration
  const totpSql = await readFile(
    new URL("../supabase/migrations/20261219000000_totp_auth.sql", import.meta.url),
    "utf8",
  );
  await db.exec(totpSql);

  // Run the POLARIS dual TOTP migration (changes join_room return type to text)
  const polarisSql = await readFile(
    new URL("../supabase/migrations/20261220000000_polaris_dual_totp.sql", import.meta.url),
    "utf8",
  );
  await db.exec(polarisSql);

  // Run the digit swap migration (password TOTP → 8 digits, identity TOTP → 5 digits)
  const digitSwapSql = await readFile(
    new URL("../supabase/migrations/20261221000000_polaris_digit_swap.sql", import.meta.url),
    "utf8",
  );
  await db.exec(digitSwapSql);

  // Run the room_code migration (adds room_code column, changes create_room
  // return type to jsonb, updates site_admin_list_rooms)
  const roomCodeSql = await readFile(
    new URL("../supabase/migrations/20261222000000_room_code.sql", import.meta.url),
    "utf8",
  );
  await db.exec(roomCodeSql);

  // Run the set_recovery_phrase migration
  const recoverySql = await readFile(
    new URL("../supabase/migrations/20261223000000_set_recovery_phrase.sql", import.meta.url),
    "utf8",
  );
  await db.exec(recoverySql);

  // Run the strict attachment policies migration
  const strictSql = await readFile(
    new URL("../supabase/migrations/20261224000000_strict_attachment_policies.sql", import.meta.url),
    "utf8",
  );
  await db.exec(strictSql);

  // Run the profile features migration
  const profileSql = await readFile(
    new URL("../supabase/migrations/20261225000000_profile_features.sql", import.meta.url),
    "utf8",
  );
  await db.exec(profileSql);

  // Run the auto-delete inactive users migration
  const autoDeleteSql = await readFile(
    new URL("../supabase/migrations/20261226000000_auto_delete_inactive.sql", import.meta.url),
    "utf8",
  );
  await db.exec(autoDeleteSql);

  return db;
}

async function setCurrentUser(db, userId) {
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
}

// ── Tests ───────────────────────────────────────────────────────────

test("hexToBase32 produces valid base32 for a known input", () => {
  // RFC 6238 test vector secret (20 bytes)
  const hex = "3132333435363738393031323334353637383930";
  const base32 = hexToBase32(hex);
  // "12345678901234567890" in base32 is "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
  assert.equal(base32, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
});

test("hexToBase32 handles empty input", () => {
  assert.equal(hexToBase32(""), "");
});

test("the SQL verify_totp_code function matches the Node.js TOTP computation", async () => {
  const db = await createTotpDb();
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secretHex);

  const { rows } = await db.query(
    "SELECT public.verify_totp_code($1, $2) as ok",
    [secretHex, code],
  );
  assert.ok(rows[0].ok, "SQL TOTP verification should match Node.js computation");
});

test("verify_totp_code rejects a wrong code", async () => {
  const db = await createTotpDb();
  const secretHex = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.verify_totp_code($1, $2) as ok",
    [secretHex, "00000000"],
  );
  // 00000000 is extremely unlikely to match a random secret
  assert.ok(!rows[0].ok || rows[0].ok === false || rows[0].ok === null,
    "Random code should not match (with overwhelming probability)");
});

test("verify_totp_code rejects null secret", async () => {
  const db = await createTotpDb();
  const { rows } = await db.query(
    "SELECT public.verify_totp_code(NULL, '12345678') as ok",
  );
  assert.equal(rows[0].ok, false);
});

test("verify_totp_code rejects null code", async () => {
  const db = await createTotpDb();
  const secretHex = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.verify_totp_code($1, NULL) as ok",
    [secretHex],
  );
  assert.equal(rows[0].ok, false);
});

test("verify_totp_code accepts codes within the ±1 clock drift window", async () => {
  const db = await createTotpDb();
  const secretHex = crypto.randomBytes(20).toString("hex");
  // Compute the code for the previous time step
  const code = computeTotp(secretHex, -1);
  const { rows } = await db.query(
    "SELECT public.verify_totp_code($1, $2) as ok",
    [secretHex, code],
  );
  assert.ok(rows[0].ok, "Previous time step code should be accepted (±1 window)");
});

test("room_has_totp returns false for a room without TOTP", async () => {
  const db = await createTotpDb();
  const userId = crypto.randomUUID();
  await setCurrentUser(db, userId);

  // Create a room without TOTP
  await db.query("SET ROLE authenticated");
  await db.query(
    "SELECT public.create_room('test-room', 'pass123', 'recovery-pass', true)",
  );
  const { rows } = await db.query(
    "SELECT public.room_has_totp('test-room') as has_totp",
  );
  await db.query("RESET ROLE");
  assert.equal(rows[0].has_totp, false);
});

test("enable_room_totp stores the secret after code verification", async () => {
  const db = await createTotpDb();
  const userId = crypto.randomUUID();
  await setCurrentUser(db, userId);

  await db.query("SET ROLE authenticated");
  await db.query(
    "SELECT public.create_room('totp-room', 'pass123', 'recovery-pass', true)",
  );

  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secretHex);

  const { rows } = await db.query(
    "SELECT public.enable_room_totp('totp-room', $1, $2) as ok",
    [secretHex, code],
  );
  assert.ok(rows[0].ok, "enable_room_totp should return true with a valid code");

  // Verify the secret was stored
  const { rows: checkRows } = await db.query(
    "SELECT public.room_has_totp('totp-room') as has_totp",
  );
  assert.ok(checkRows[0].has_totp, "room_has_totp should return true after enabling");

  await db.query("RESET ROLE");
});

test("enable_room_totp rejects an invalid code", async () => {
  const db = await createTotpDb();
  const userId = crypto.randomUUID();
  await setCurrentUser(db, userId);

  await db.query("SET ROLE authenticated");
  await db.query(
    "SELECT public.create_room('totp-room2', 'pass123', 'recovery-pass', true)",
  );

  const secretHex = crypto.randomBytes(20).toString("hex");

  const { rows } = await db.query(
    "SELECT public.enable_room_totp('totp-room2', $1, '999999') as ok",
    [secretHex],
  );
  assert.ok(!rows[0].ok, "enable_room_totp should return false with an invalid code");

  await db.query("RESET ROLE");
});

test("join_room with TOTP enabled requires a valid code", async () => {
  const db = await createTotpDb();
  const adminId = crypto.randomUUID();
  const userId = crypto.randomUUID();

  // Insert both users into auth.users (required by FK on auth_attempts)
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [userId]);

  // Admin creates room and enables TOTP
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(
    "SELECT public.create_room('secure-room', 'pass123', 'recovery-pass', true)",
  );
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secretHex);
  await db.query(
    "SELECT public.enable_room_totp('secure-room', $1, $2)",
    [secretHex, code],
  );
  await db.query("RESET ROLE");

  // Another user tries to join without TOTP code — should fail (returns null)
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
  const { rows: noCode } = await db.query(
    "SELECT public.join_room('secure-room', 'pass123', NULL) as ok",
  );
  assert.equal(noCode[0].ok, null, "join_room without TOTP code should return null");

  // Join with valid TOTP code — should succeed (returns the room ID)
  const code2 = computeTotp(secretHex);
  const { rows: withCode } = await db.query(
    "SELECT public.join_room('secure-room', 'pass123', $1) as ok",
    [code2],
  );
  assert.equal(withCode[0].ok, "secure-room", "join_room with valid TOTP code should return the room ID");

  await db.query("RESET ROLE");
});

test("disable_room_totp removes the secret after code verification", async () => {
  const db = await createTotpDb();
  const userId = crypto.randomUUID();
  await setCurrentUser(db, userId);

  await db.query("SET ROLE authenticated");
  await db.query(
    "SELECT public.create_room('disable-room', 'pass123', 'recovery-pass', true)",
  );
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secretHex);
  await db.query(
    "SELECT public.enable_room_totp('disable-room', $1, $2)",
    [secretHex, code],
  );

  // Disable with valid code
  const code2 = computeTotp(secretHex);
  const { rows } = await db.query(
    "SELECT public.disable_room_totp('disable-room', $1) as ok",
    [code2],
  );
  assert.ok(rows[0].ok, "disable_room_totp should return true with a valid code");

  // Verify TOTP is no longer enabled
  const { rows: checkRows } = await db.query(
    "SELECT public.room_has_totp('disable-room') as has_totp",
  );
  assert.ok(!checkRows[0].has_totp, "room_has_totp should return false after disabling");

  await db.query("RESET ROLE");
});

test("a non-admin cannot enable TOTP on a room", async () => {
  const db = await createTotpDb();
  const adminId = crypto.randomUUID();
  const otherId = crypto.randomUUID();

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(
    "SELECT public.create_room('admin-room', 'pass123', 'recovery-pass', true)",
  );
  await db.query("RESET ROLE");

  // Another user tries to enable TOTP
  await setCurrentUser(db, otherId);
  await db.query("SET ROLE authenticated");
  const secretHex = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secretHex);
  const { rows } = await db.query(
    "SELECT public.enable_room_totp('admin-room', $1, $2) as ok",
    [secretHex, code],
  );
  assert.ok(!rows[0].ok, "Non-admin should not be able to enable TOTP");
  await db.query("RESET ROLE");
});

// Batch 7 tests: O-4 (protected room), O-8 (TOTP replay).
// Verifies the POLARIS room cannot be deleted by room-admin functions,
// and that a TOTP code cannot be used twice.

import { test } from "node:test";
import { strict as assert } from "node:assert";
import crypto from "node:crypto";
import { createTestDb } from "./testDbHelper.mjs";

async function setupUser(db, userId, displayName) {
  await db.query(`INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [userId]);
  await db.query(
    `INSERT INTO profiles (user_id, display_name) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`,
    [userId, displayName],
  );
}

async function setupRoom(db, adminId, roomCode, isSiteAdmin = false) {
  const roomId = `room-${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO rooms (id, name, room_code, admin_user_id, created_by, password_hash, encryption_enabled, was_ever_encrypted, is_site_admin)
     VALUES ($1, 'Test Room', $2, $3::uuid, $3::uuid, 'dummyhash', false, false, $4)`,
    [roomId, roomCode, adminId, isSiteAdmin],
  );
  return roomId;
}

test("O-4: is_protected_room returns true for site-admin rooms", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin");
  const roomId = await setupRoom(db, adminId, "TSTO4A", true);

  const { rows } = await db.query("SELECT public.is_protected_room($1) AS protected", [roomId]);
  assert.equal(rows[0].protected, true);
});

test("O-4: is_protected_room returns false for regular rooms", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin");
  const roomId = await setupRoom(db, adminId, "TSTO4B", false);

  const { rows } = await db.query("SELECT public.is_protected_room($1) AS protected", [roomId]);
  assert.equal(rows[0].protected, false);
});

test("O-8: TOTP code cannot be replayed within the same time step", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-totp");

  // Generate a real TOTP secret and compute a valid code.
  const secretHex = crypto.randomBytes(20).toString("hex");
  const roomId = `room-${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO rooms (id, name, room_code, admin_user_id, created_by, password_hash, encryption_enabled, was_ever_encrypted, totp_secret)
     VALUES ($1, 'TOTP Room', 'TSTTOTP', $2::uuid, $2::uuid, 'dummyhash', false, false, $3)`,
    [roomId, adminId, secretHex],
  );

  // Compute an 8-digit TOTP code for the current time step.
  // B-4: verify_totp_code uses 8 digits (Key B / password TOTP) per the
  // digit_swap spec. The batch7_polaris_hardening migration had accidentally
  // reverted it to 6 digits; the baseline corrects this.
  const counter = Math.floor(Date.now() / 30000);
  const key = Buffer.from(secretHex, "hex");
  const { createHmac } = await import("node:crypto");
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    100000000;
  const codeStr = String(code).padStart(8, "0");

  // First use should succeed.
  const r1 = await db.query("SELECT public.verify_totp_code($1, $2) AS ok", [secretHex, codeStr]);
  assert.equal(r1.rows[0].ok, true, "First use should succeed");

  // Second use of the same code should fail (replay).
  const r2 = await db.query("SELECT public.verify_totp_code($1, $2) AS ok", [secretHex, codeStr]);
  assert.equal(r2.rows[0].ok, false, "Replay should be rejected");
});

test("O-8: verify_totp_code rejects null/empty inputs", async () => {
  const db = await createTestDb();
  const r1 = await db.query("SELECT public.verify_totp_code(NULL, '123456') AS ok");
  assert.equal(r1.rows[0].ok, false);
  const r2 = await db.query("SELECT public.verify_totp_code('abc', NULL) AS ok");
  assert.equal(r2.rows[0].ok, false);
});

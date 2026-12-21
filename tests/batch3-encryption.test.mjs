// Batch 3 tests: H-3 encryption immutability.
// Verifies the DB trigger prevents disabling encryption once enabled.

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

async function setupRoom(db, adminId, roomCode, encryptionEnabled, wasEverEncrypted) {
  const roomId = `room-${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO rooms (id, name, room_code, admin_user_id, created_by, password_hash, encryption_enabled, was_ever_encrypted)
     VALUES ($1, 'Test Room', $2, $3::uuid, $3::uuid, 'dummyhash', $4, $5)`,
    [roomId, roomCode, adminId, encryptionEnabled, wasEverEncrypted],
  );
  return roomId;
}

test("trigger prevents disabling encryption once was_ever_encrypted is true", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-lock");

  const roomId = await setupRoom(db, adminId, "TSTLOCK1", true, true);

  // Attempt to disable encryption — should raise
  await assert.rejects(
    db.query("UPDATE public.rooms SET encryption_enabled = false WHERE id = $1", [roomId]),
    /Encryption cannot be disabled/,
  );
});

test("trigger allows enabling encryption (false → true)", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-enable");

  const roomId = await setupRoom(db, adminId, "TSTEN1", false, false);

  // Enabling should work
  await db.query(
    "UPDATE public.rooms SET encryption_enabled = true, was_ever_encrypted = true WHERE id = $1",
    [roomId],
  );

  const { rows } = await db.query(
    "SELECT encryption_enabled, was_ever_encrypted FROM public.rooms WHERE id = $1",
    [roomId],
  );
  assert.equal(rows[0].encryption_enabled, true);
  assert.equal(rows[0].was_ever_encrypted, true);
});

test("trigger keeps was_ever_encrypted sticky (cannot un-set it)", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-sticky");

  const roomId = await setupRoom(db, adminId, "TSTSTK1", true, true);

  // Try to set was_ever_encrypted back to false (while keeping encryption on)
  await db.query(
    "UPDATE public.rooms SET was_ever_encrypted = false WHERE id = $1",
    [roomId],
  );

  const { rows } = await db.query(
    "SELECT was_ever_encrypted FROM public.rooms WHERE id = $1",
    [roomId],
  );
  assert.equal(rows[0].was_ever_encrypted, true);
});

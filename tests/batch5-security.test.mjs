// Batch 5 tests: M-3 — announcement forgery and outside link prevention.
// Verifies the column-level INSERT grant and CHECK constraints.

import { test } from "node:test";
import { strict as assert } from "node:assert";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";

async function setupUser(db, userId, displayName) {
  await db.query(`INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [userId]);
  await db.query(
    `INSERT INTO profiles (user_id, display_name) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`,
    [userId, displayName],
  );
}

async function setupRoom(db, adminId, roomCode) {
  const roomId = `room-${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO rooms (id, name, room_code, admin_user_id, created_by, password_hash, encryption_enabled, was_ever_encrypted)
     VALUES ($1, 'Test Room', $2, $3::uuid, $3::uuid, 'dummyhash', false, false)`,
    [roomId, roomCode, adminId],
  );
  return roomId;
}

test("M-3: member cannot INSERT is_announcement via column-level grant", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin");
  const roomId = await setupRoom(db, adminId, "TSTM3A");
  const memberId = crypto.randomUUID();
  await setupUser(db, memberId, "member");

  await db.query(`INSERT INTO room_members (room_id, user_id) VALUES ($1, $2::uuid)`, [roomId, memberId]);

  await setCurrentUser(db, memberId);
  await db.query("SET ROLE authenticated");

  // The column-level grant excludes is_announcement, so this should fail
  await assert.rejects(
    db.query(
      `INSERT INTO messages (room_id, sender_name, content, media_type, is_announcement, announcement_data)
       VALUES ($1, 'fake-admin', 'Encryption key updated!', 'text', true, '{"fake": true}'::jsonb)`,
      [roomId],
    ),
    /permission denied|denied for table/i,
  );
  await db.query("RESET ROLE");
});

test("M-3: media_path with '://' is rejected by CHECK constraint", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin");
  const roomId = await setupRoom(db, adminId, "TSTM3B");

  await assert.rejects(
    db.query(
      `INSERT INTO messages (room_id, sender_name, content, media_type, media_path)
       VALUES ($1, 'user', 'look at this', 'document', 'https://evil.example/x')`,
      [roomId],
    ),
    /messages_media_path_no_url_check|check constraint/i,
  );
});

test("M-3: avatar_path with '://' is rejected by CHECK constraint", async () => {
  const db = await createTestDb();
  const userId = crypto.randomUUID();
  await setupUser(db, userId, "user");

  await assert.rejects(
    db.query(
      `UPDATE profiles SET avatar_path = 'https://evil.example/avatar.png' WHERE user_id = $1::uuid`,
      [userId],
    ),
    /profiles_avatar_path_no_url_check|check constraint/i,
  );
});

test("M-3: member can still send a normal message (column grant works)", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin");
  const roomId = await setupRoom(db, adminId, "TSTM3D");
  const memberId = crypto.randomUUID();
  await setupUser(db, memberId, "member");
  await db.query(`INSERT INTO room_members (room_id, user_id) VALUES ($1, $2::uuid)`, [roomId, memberId]);

  await setCurrentUser(db, memberId);
  await db.query("SET ROLE authenticated");

  // A normal message (no announcement columns) should succeed.
  // The RLS policy requires sender_user_id = auth.uid().
  const result = await db.query(
    `INSERT INTO messages (room_id, sender_name, sender_user_id, content, media_type)
     VALUES ($1, 'member', $2::uuid, 'hello', 'text') RETURNING id`,
    [roomId, memberId],
  );
  assert.equal(result.rows.length, 1);
  await db.query("RESET ROLE");
});

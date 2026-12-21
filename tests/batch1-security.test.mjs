// Tests for Batch 1 security fixes (H-2, M-1, M-5, L-9, L-11).
// These use role-switching to verify grants and policies actually work
// as the authenticated role, not just as the database owner.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";

const TEST_USER_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TEST_USER_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const TEST_ROOM = "testroom-batch1";

async function setupRoom(db, adminId) {
  await db.query("RESET ROLE");
  // Create admin user + profile
  await db.query(`INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [adminId]);
  await db.query(
    `INSERT INTO profiles (user_id, display_name) VALUES ($1::uuid, 'Admin') ON CONFLICT DO NOTHING`,
    [adminId],
  );
  // Create a room with the admin (created_by is text, admin_user_id is uuid)
  await db.query(
    `INSERT INTO rooms (id, name, room_code, admin_user_id, created_by, encryption_enabled, was_ever_encrypted)
     VALUES ($1, 'Test Room', 'TESTCODE', $2::uuid, $3, false, false) ON CONFLICT DO NOTHING`,
    [TEST_ROOM, adminId, adminId],
  );
  await db.query(
    `INSERT INTO room_members (room_id, user_id) VALUES ($1, $2::uuid) ON CONFLICT DO NOTHING`,
    [TEST_ROOM, adminId],
  );
}

describe("Batch 1: H-2 — Storage DELETE policy", () => {
  it("a non-admin member cannot delete another member's file", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    // Add member B
    await db.query(`INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [TEST_USER_B]);
    await db.query(
      `INSERT INTO profiles (user_id, display_name) VALUES ($1::uuid, 'Member B') ON CONFLICT DO NOTHING`,
      [TEST_USER_B],
    );
    await db.query(
      `INSERT INTO room_members (room_id, user_id) VALUES ($1, $2::uuid) ON CONFLICT DO NOTHING`,
      [TEST_ROOM, TEST_USER_B],
    );

    // User A uploads a file
    await db.query("RESET ROLE");
    await db.query(
      `INSERT INTO storage.objects (bucket_id, name, owner_id)
       VALUES ('chat-media', '${TEST_ROOM}/abc123-file.png', '${TEST_USER_A}')`,
    );

    // User B (member but not owner, not admin) tries to delete it
    await setCurrentUser(db, TEST_USER_B);
    await db.query("SET ROLE authenticated");
    const result = await db.query(
      `DELETE FROM storage.objects WHERE name = '${TEST_ROOM}/abc123-file.png' RETURNING id`,
    );
    await db.query("RESET ROLE");

    // Should delete 0 rows — B is not the owner or admin
    assert.equal(result.rowCount, 0, "Member B should not be able to delete A's file");
  });

  it("the uploader can delete their own file", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    // User A uploads
    await db.query("RESET ROLE");
    await db.query(
      `INSERT INTO storage.objects (bucket_id, name, owner_id)
       VALUES ('chat-media', '${TEST_ROOM}/my-file.png', '${TEST_USER_A}')`,
    );

    // User A deletes their own file
    await setCurrentUser(db, TEST_USER_A);
    await db.query("SET ROLE authenticated");
    const result = await db.query(
      `DELETE FROM storage.objects WHERE name = '${TEST_ROOM}/my-file.png' RETURNING id`,
    );
    await db.query("RESET ROLE");

    assert.equal(result.rowCount, 1, "Owner should be able to delete their own file");
  });

  it("the room admin can delete any file in their room", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    // Member B uploads
    await db.query(`INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [TEST_USER_B]);
    await db.query(
      `INSERT INTO profiles (user_id, display_name) VALUES ($1::uuid, 'Member B') ON CONFLICT DO NOTHING`,
      [TEST_USER_B],
    );
    await db.query(
      `INSERT INTO room_members (room_id, user_id) VALUES ($1, $2::uuid) ON CONFLICT DO NOTHING`,
      [TEST_ROOM, TEST_USER_B],
    );
    await db.query("RESET ROLE");
    await db.query(
      `INSERT INTO storage.objects (bucket_id, name, owner_id)
       VALUES ('chat-media', '${TEST_ROOM}/b-file.png', '${TEST_USER_B}')`,
    );

    // Admin (User A) deletes B's file
    await setCurrentUser(db, TEST_USER_A);
    await db.query("SET ROLE authenticated");
    const result = await db.query(
      `DELETE FROM storage.objects WHERE name = '${TEST_ROOM}/b-file.png' RETURNING id`,
    );
    await db.query("RESET ROLE");

    assert.equal(result.rowCount, 1, "Admin should be able to delete any file in their room");
  });
});

describe("Batch 1: M-1 — Profile column grants", () => {
  it("authenticated user can update allowed columns", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    await setCurrentUser(db, TEST_USER_A);
    await db.query("SET ROLE authenticated");
    const result = await db.query(
      `UPDATE profiles SET status = 'Away', theme_color = 'navy', hide_presence = false
       WHERE user_id = '${TEST_USER_A}' RETURNING status, theme_color`,
    );
    await db.query("RESET ROLE");

    assert.equal(result.rowCount, 1);
    assert.equal(result.rows[0].status, "Away");
    assert.equal(result.rows[0].theme_color, "navy");
  });

  it("authenticated user cannot update updated_at directly", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    await setCurrentUser(db, TEST_USER_A);
    await db.query("SET ROLE authenticated");
    // This should fail because updated_at grant was revoked
    await assert.rejects(
      db.query(
        `UPDATE profiles SET updated_at = '2020-01-01' WHERE user_id = '${TEST_USER_A}'`,
      ),
      /permission denied/,
    );
    await db.query("RESET ROLE");
  });

  it("the trigger sets updated_at automatically", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    // Get original updated_at
    await db.query("RESET ROLE");
    const before = await db.query(
      `SELECT updated_at FROM profiles WHERE user_id = '${TEST_USER_A}'`,
    );
    const oldTime = before.rows[0].updated_at;

    // Wait a moment
    await new Promise((r) => setTimeout(r, 50));

    // Update as the user
    await setCurrentUser(db, TEST_USER_A);
    await db.query("SET ROLE authenticated");
    await db.query(`UPDATE profiles SET bio = 'New bio' WHERE user_id = '${TEST_USER_A}'`);
    await db.query("RESET ROLE");

    // Check updated_at was auto-updated
    const after = await db.query(
      `SELECT updated_at FROM profiles WHERE user_id = '${TEST_USER_A}'`,
    );
    assert.notEqual(
      after.rows[0].updated_at,
      oldTime,
      "updated_at should have changed via trigger",
    );
  });
});

describe("Batch 1: L-9 — hide_presence clears last_seen_at", () => {
  it("turning on hide_presence nulls last_seen_at", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    // Set a last_seen_at value
    await db.query("RESET ROLE");
    await db.query(
      `UPDATE profiles SET last_seen_at = now() WHERE user_id = '${TEST_USER_A}'`,
    );

    // Turn on hide_presence as the user
    await setCurrentUser(db, TEST_USER_A);
    await db.query("SET ROLE authenticated");
    await db.query(`UPDATE profiles SET hide_presence = true WHERE user_id = '${TEST_USER_A}'`);
    await db.query("RESET ROLE");

    // last_seen_at should be NULL now
    const result = await db.query(
      `SELECT last_seen_at, hide_presence FROM profiles WHERE user_id = '${TEST_USER_A}'`,
    );
    assert.equal(result.rows[0].hide_presence, true);
    assert.equal(result.rows[0].last_seen_at, null, "last_seen_at should be NULL when hide_presence is on");
  });
});

describe("Batch 1: L-11 — is_site_admin_user ignores parameter", () => {
  it("returns false for a non-admin caller even if passed an admin's id", async () => {
    const db = await createTestDb();
    await setupRoom(db, TEST_USER_A);

    // Create a site admin room
    const ADMIN_ROOM = "admin-room-l11";
    await db.query(
      `INSERT INTO rooms (id, name, room_code, admin_user_id, created_by, is_site_admin, password_hash, encryption_enabled, was_ever_encrypted)
       VALUES ('${ADMIN_ROOM}', 'Admin Room', 'ADMNCODE', '${TEST_USER_A}'::uuid, '${TEST_USER_A}', true, 'dummyhash', false, false)`,
    );
    await db.query(
      `INSERT INTO room_members (room_id, user_id) VALUES ('${ADMIN_ROOM}', '${TEST_USER_A}')`,
    );

    // User B is NOT a site admin
    await db.query(`INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [TEST_USER_B]);
    await db.query(
      `INSERT INTO profiles (user_id, display_name) VALUES ($1::uuid, 'B') ON CONFLICT DO NOTHING`,
      [TEST_USER_B],
    );

    // B calls is_site_admin_user passing A's UUID
    await setCurrentUser(db, TEST_USER_B);
    await db.query("SET ROLE authenticated");
    const result = await db.query(
      `SELECT public.is_site_admin_user('${TEST_USER_A}'::uuid) as is_admin`,
    );
    await db.query("RESET ROLE");

    // Should be false — the function checks auth.uid() (B), not the parameter
    assert.equal(result.rows[0].is_admin, false, "B should not be able to learn A is a site admin");
  });
});

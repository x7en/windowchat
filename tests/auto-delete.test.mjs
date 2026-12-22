import assert from "node:assert/strict";
import { test } from "node:test";

import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";

// ── Helper: create a profile directly (without making user a room admin) ──
async function createProfile(db, userId, daysAgo = 0) {
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [userId]);
  // Insert profile directly — assign_user_tag trigger assigns the #tag
  await db.query(
    "INSERT INTO public.profiles (user_id, display_name) VALUES ($1, $2)",
    [userId, "user-" + userId.slice(0, 6)],
  );
  if (daysAgo > 0) {
    const past = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    // The profiles_set_timestamps trigger (migration 20261227) auto-sets
    // updated_at on UPDATE, and the batch2 migration added last_active_at.
    // We disable the trigger temporarily to simulate an old profile.
    await db.query("ALTER TABLE public.profiles DISABLE TRIGGER profiles_set_timestamps");
    await db.query(
      "UPDATE public.profiles SET last_seen_at = $1, updated_at = $1, last_active_at = $1 WHERE user_id = $2",
      [past, userId],
    );
    // Simulate the 14-day quarantine having already elapsed so the
    // cleanup function will actually delete this user.
    if (daysAgo > 14) {
      const quarantinePast = new Date(Date.now() - (daysAgo - 1) * 86_400_000).toISOString();
      await db.query(
        "UPDATE public.profiles SET pending_deletion_at = $1 WHERE user_id = $2",
        [quarantinePast, userId],
      );
    }
    await db.query("ALTER TABLE public.profiles ENABLE TRIGGER profiles_set_timestamps");
  }
}

// ── Helper: set up an admin with a site-admin room ───────────────────
async function setupAdmin(db, adminId, roomName) {
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(
    "SELECT public.create_room($1, 'pass', 'test-phrase', true, NULL::text)",
    [roomName],
  );
  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET is_site_admin = true WHERE id = $1", [roomName]);
}

// ── Tests ─────────────────────────────────────────────────────────────

test("get_inactive_user_count returns zero when no inactive users", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupAdmin(db, adminId, "admin-test");

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT * FROM public.get_inactive_user_count(90)");
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].inactive_profiles), 0);
  await db.query("RESET ROLE");
});

test("get_inactive_user_count detects inactive profiles", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  const inactiveId = crypto.randomUUID();

  await setupAdmin(db, adminId, "admin-test2");
  await createProfile(db, inactiveId, 100);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT * FROM public.get_inactive_user_count(90)");
  assert.equal(Number(rows[0].inactive_profiles), 1);
  assert.equal(Number(rows[0].recycled_tags_available), 1);
  await db.query("RESET ROLE");
});

test("prevent_deletion flag excludes user from cleanup count", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  const protectedId = crypto.randomUUID();

  await setupAdmin(db, adminId, "admin-test3");
  await createProfile(db, protectedId, 100);
  await db.query("UPDATE public.profiles SET prevent_deletion = true WHERE user_id = $1", [protectedId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT * FROM public.get_inactive_user_count(90)");
  assert.equal(Number(rows[0].inactive_profiles), 0);
  await db.query("RESET ROLE");
});

test("room admins are never counted as inactive", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupAdmin(db, adminId, "admin-owned");

  const past = new Date(Date.now() - 365 * 86_400_000).toISOString();
  await db.query("UPDATE public.profiles SET last_seen_at = $1, updated_at = $1 WHERE user_id = $2", [past, adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT * FROM public.get_inactive_user_count(90)");
  assert.equal(Number(rows[0].inactive_profiles), 0);
  await db.query("RESET ROLE");
});

test("cleanup_inactive_users deletes inactive profiles and recycles tags", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  const inactiveId = crypto.randomUUID();

  await setupAdmin(db, adminId, "admin-test4");
  await createProfile(db, inactiveId, 100);

  const { rows: tagRows } = await db.query("SELECT user_tag FROM public.profiles WHERE user_id = $1", [inactiveId]);
  const recycledTag = tagRows[0].user_tag;
  assert.ok(recycledTag, "User should have a tag");

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT * FROM public.cleanup_inactive_users(90, false)");
  assert.equal(Number(rows[0].deleted_count), 1);
  assert.equal(Number(rows[0].recycled_tags), 1);

  const { rows: profileCheck } = await db.query("SELECT * FROM public.profiles WHERE user_id = $1", [inactiveId]);
  assert.equal(profileCheck.length, 0);

  const { rows: tagCheck } = await db.query("SELECT * FROM public.profiles WHERE user_tag = $1", [recycledTag]);
  assert.equal(tagCheck.length, 0, "Tag should be freed after deletion");
  await db.query("RESET ROLE");
});

test("cleanup_inactive_users respects prevent_deletion", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  const protectedId = crypto.randomUUID();

  await setupAdmin(db, adminId, "admin-test5");
  await createProfile(db, protectedId, 100);
  await db.query("UPDATE public.profiles SET prevent_deletion = true WHERE user_id = $1", [protectedId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT * FROM public.cleanup_inactive_users(90, false)");
  assert.equal(Number(rows[0].deleted_count), 0);
  await db.query("RESET ROLE");

  // Must RESET ROLE before checking — RLS on profiles blocks authenticated
  // from seeing profiles of users they don't share a room with.
  const { rows: profileCheck } = await db.query("SELECT * FROM public.profiles WHERE user_id = $1", [protectedId]);
  assert.equal(profileCheck.length, 1, "Protected user should not be deleted");
});

test("set_prevent_deletion lets a user toggle their own flag", async () => {
  const db = await createTestDb();
  const userId = crypto.randomUUID();
  await createProfile(db, userId, 0);

  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT public.set_prevent_deletion(true) as ok");
  assert.equal(rows[0].ok, true);

  const { rows: checkRows } = await db.query("SELECT prevent_deletion FROM public.profiles WHERE user_id = $1", [userId]);
  assert.equal(checkRows[0].prevent_deletion, true);

  await db.query("SELECT public.set_prevent_deletion(false)");
  const { rows: checkRows2 } = await db.query("SELECT prevent_deletion FROM public.profiles WHERE user_id = $1", [userId]);
  assert.equal(checkRows2[0].prevent_deletion, false);
  await db.query("RESET ROLE");
});

test("cleanup_inactive_users deletes orphaned auth.users", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupAdmin(db, adminId, "admin-test6");

  const orphanId = crypto.randomUUID();
  const past = new Date(Date.now() - 100 * 86_400_000).toISOString();
  await db.query("INSERT INTO auth.users (id, created_at) VALUES ($1, $2)", [orphanId, past]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query("SELECT * FROM public.cleanup_inactive_users(90, false)");
  assert.ok(Number(rows[0].deleted_count) >= 1, "Should delete at least the orphan");

  const { rows: orphanCheck } = await db.query("SELECT * FROM auth.users WHERE id = $1", [orphanId]);
  assert.equal(orphanCheck.length, 0, "Orphan should be deleted");
  await db.query("RESET ROLE");
});

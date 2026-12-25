import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser, TEST_RECOVERY } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// G4: Three admin list functions crash with "column reference is ambiguous"
// because their RETURNS TABLE column names match the column names in their
// own SELECT queries. After the fix (table-aliased columns), all three
// should return rows (or empty sets) without error.

async function createG4Db() {
  const db = await createTestDb();

  // Load C1 (IP privacy) — it recreates admin_list_ip_bans with the
  // ip_hash/expires_at return type. Must apply cleanly after the baseline
  // fix and itself contain the alias fix.
  const c1 = await readFile(
    new URL("../supabase/migrations/20270118000000_ip_privacy.sql", import.meta.url),
    "utf8",
  );
  await db.exec(c1);

  // Load the G4 migration (idempotent re-definition).
  const g4 = await readFile(
    new URL("../supabase/migrations/20270125000000_fix_admin_list_functions.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g4);

  return db;
}

async function setupAdminRoom(db) {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(
    `SELECT public.create_room('g4room', 'roompass', '${TEST_RECOVERY}', false)`,
  );
  await db.query("RESET ROLE");
  await db.query(
    `UPDATE public.rooms SET is_site_admin = true WHERE id = 'g4room'`,
  );
  // Leave role reset — callers decide when to SET ROLE.
  return adminId;
}

/** Switch to authenticated role as the given user. */
async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
}

test("G4: list_recovery_alerts does not crash (returns empty for new room)", async () => {
  const db = await createG4Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const result = await db.query(
    "SELECT * FROM public.list_recovery_alerts('g4room')",
  );
  assert.equal(result.rows.length, 0, "new room should have no recovery alerts");
});

test("G4: list_recovery_alerts returns rows when alerts exist", async () => {
  const db = await createG4Db();
  const adminId = await setupAdminRoom(db);

  // Insert a recovery alert directly (as superuser / no RLS).
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status)
    VALUES ('g4room', 'phrase', 'pending')
  `);

  await asUser(db, adminId);

  const result = await db.query(
    "SELECT * FROM public.list_recovery_alerts('g4room')",
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].method, "phrase");
  assert.equal(result.rows[0].status, "pending");
});

test("G4: list_recovery_alerts rejects non-admin callers", async () => {
  const db = await createG4Db();
  await setupAdminRoom(db);

  // A different user.
  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [otherId]);
  await asUser(db, otherId);

  const result = await db.query(
    "SELECT * FROM public.list_recovery_alerts('g4room')",
  );
  assert.equal(result.rows.length, 0, "non-admin should get empty result");
});

test("G4: admin_list_ip_bans does not crash (returns empty when no bans)", async () => {
  const db = await createG4Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const result = await db.query(
    "SELECT * FROM public.admin_list_ip_bans('g4room')",
  );
  assert.equal(result.rows.length, 0, "room with no bans should return empty");
});

test("G4: admin_list_ip_bans returns rows when bans exist", async () => {
  const db = await createG4Db();
  const adminId = await setupAdminRoom(db);

  // Insert an IP ban directly.
  await db.query(`
    INSERT INTO public.room_ip_bans (room_id, ip_hash, banned_at, expires_at)
    VALUES ('g4room', 'abc123hash', now(), now() + interval '1 hour')
  `);

  await asUser(db, adminId);

  const result = await db.query(
    "SELECT * FROM public.admin_list_ip_bans('g4room')",
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].ip_hash, "abc123hash");
});

test("G4: admin_key_package_status does not crash (returns empty for new room)", async () => {
  const db = await createG4Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const result = await db.query(
    "SELECT * FROM public.admin_key_package_status('g4room', 'v1')",
  );
  assert.equal(result.rows.length, 0, "no key packages should return empty");
});

test("G4: admin_key_package_status returns rows when packages exist", async () => {
  const db = await createG4Db();
  const adminId = await setupAdminRoom(db);

  const recipientId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [recipientId]);

  await db.query(`
    INSERT INTO public.key_packages (room_id, key_version, recipient_user_id, admin_user_id, ephemeral_public_key, encrypted_key, created_at)
    VALUES ('g4room', 'v1', '${recipientId}', '${adminId}', 'fake-ephemeral', 'fake-encrypted', now())
  `);

  await asUser(db, adminId);

  const result = await db.query(
    "SELECT * FROM public.admin_key_package_status('g4room', 'v1')",
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].recipient_user_id, recipientId);
});

test("G4: all three functions are aliased in the migration file", async () => {
  // Static check: the migration must use table aliases (a., b., k.) not
  // bare column names in the RETURN QUERY SELECT.
  const g4 = await readFile(
    new URL("../supabase/migrations/20270125000000_fix_admin_list_functions.sql", import.meta.url),
    "utf8",
  );

  // list_recovery_alerts uses alias "a."
  assert.match(g4, /SELECT a\.id, a\.method, a\.status, a\.created_at, a\.completes_at/);
  assert.match(g4, /FROM public\.polaris_recovery_alerts a/);

  // admin_list_ip_bans uses alias "b."
  assert.match(g4, /SELECT b\.ip_hash, b\.banned_at, b\.expires_at/);
  assert.match(g4, /FROM public\.room_ip_bans b/);

  // admin_key_package_status uses alias "k."
  assert.match(g4, /SELECT k\.recipient_user_id, k\.imported_at, k\.created_at/);
  assert.match(g4, /FROM public\.key_packages k/);
});

test("G4: PolarisDashboard loadRecoveryAlerts catch sets empty array (not silent ignore)", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../src/components/PolarisDashboard.tsx", import.meta.url),
    "utf8",
  );

  // Find the loadRecoveryAlerts function block.
  const fnStart = src.indexOf("async function loadRecoveryAlerts()");
  assert.ok(fnStart > 0, "loadRecoveryAlerts function must exist");

  // Grab from the function start to the next function definition.
  const nextFn = src.indexOf("async function", fnStart + 10);
  const fnBlock = src.slice(fnStart, nextFn > 0 ? nextFn : undefined);

  // Must NOT contain the old "// ignore" comment.
  assert.doesNotMatch(fnBlock, /\/\/\s*ignore/,
    "loadRecoveryAlerts catch must not silently ignore errors");

  // Must contain setRecoveryAlerts([]) to show the failure.
  assert.match(fnBlock, /setRecoveryAlerts\(\[\]\)/,
    "loadRecoveryAlerts catch must clear alerts to empty array on error");
});

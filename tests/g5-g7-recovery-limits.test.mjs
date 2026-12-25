import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser, TEST_RECOVERY } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// G5+G7: One pending recovery per room, cancel-all + burn phrase,
// fair rate limits (per-account + per-room), revoke anon on
// use_recovery_code, drop start_phrase_recovery.

async function createG5G7Db() {
  const db = await createTestDb();
  // Load B0 (security flags).
  const b0 = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b0);
  // Load B1+B2 (has_active_admin_session, has_step_up).
  const b1b2 = await readFile(
    new URL("../supabase/migrations/20270123000000_admin_session_enforcement.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b1b2);
  // Load B4 (recovery overhaul — reclaim_admin, use_recovery_code, send_recovery_alert).
  const b4 = await readFile(
    new URL("../supabase/migrations/20270124000000_recovery_overhaul.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b4);
  // Load G1 (record_step_up 3-arg — needed for TOTP enable).
  const g1 = await readFile(
    new URL("../supabase/migrations/20270126000000_record_step_up_code_verify.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g1);
  // Load G5+G7.
  const g5g7 = await readFile(
    new URL("../supabase/migrations/20270128000000_recovery_fair_limits.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g5g7);
  return db;
}

async function setupAdminRoom(db, roomName = "g5room") {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(
    `SELECT public.create_room('${roomName}', 'pass', '${TEST_RECOVERY}', false)`,
  );
  await db.query("RESET ROLE");
  await db.query(`UPDATE public.rooms SET is_site_admin = true WHERE id = '${roomName}'`);
  return adminId;
}

async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
}

// ── G5: One pending recovery per room ──

test("G5: partial unique index prevents two pending alerts for same room", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);

  // Insert one pending alert directly.
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status, completes_at)
    VALUES ('g5room', 'phrase', 'pending', now() + interval '24 hours')
  `);

  // Try to insert a second pending — should fail (unique violation).
  let threw = false;
  try {
    await db.query(`
      INSERT INTO public.polaris_recovery_alerts (room_id, method, status, completes_at)
      VALUES ('g5room', 'phrase', 'pending', now() + interval '24 hours')
    `);
  } catch {
    threw = true;
  }
  assert.ok(threw, "Second pending alert for same room must be rejected");
  await db.close();
});

test("G5: non-pending alerts don't conflict with the unique index", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);

  // Insert a completed alert — should not conflict.
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status)
    VALUES ('g5room', 'code', 'completed')
  `);
  // Insert a pending alert — should work (no conflict with completed).
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status, completes_at)
    VALUES ('g5room', 'phrase', 'pending', now() + interval '24 hours')
  `);
  // Insert another completed — should work.
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status)
    VALUES ('g5room', 'code', 'completed')
  `);

  const { rows } = await db.query("SELECT count(*) as cnt FROM public.polaris_recovery_alerts WHERE room_id = 'g5room'");
  assert.equal(rows[0].cnt, 3);
  await db.close();
});

// ── G5: cancel_recovery cancels ALL + burns phrase ──

test("G5: cancel_recovery cancels all pending and burns the recovery phrase", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);

  // Create a pending alert.
  const { rows: alertRows } = await db.query(
    "SELECT public.send_recovery_alert('g5room', 'phrase', 'pending') as id",
  );
  const alertId = alertRows[0].id;

  // Cancel it as the admin.
  await asUser(db, adminId);
  const { rows: cancelRows } = await db.query(
    "SELECT public.cancel_recovery($1) as ok", [alertId],
  );
  assert.equal(cancelRows[0].ok, true, "cancel should succeed");

  // All pending alerts for this room should be cancelled.
  const { rows: pendingRows } = await db.query(
    "SELECT count(*) as cnt FROM public.polaris_recovery_alerts WHERE room_id = 'g5room' AND status = 'pending'",
  );
  assert.equal(pendingRows[0].cnt, 0, "No pending alerts should remain");

  // The recovery phrase should be burned (admin_recovery_hash = NULL).
  await db.query("RESET ROLE");
  const { rows: roomRows } = await db.query(
    "SELECT admin_recovery_hash FROM public.rooms WHERE id = 'g5room'",
  );
  assert.equal(roomRows[0].admin_recovery_hash, null, "Recovery phrase must be burned");
  await db.close();
});

test("G5: cancel_recovery rejects non-admin", async () => {
  const db = await createG5G7Db();
  await setupAdminRoom(db);

  const { rows: alertRows } = await db.query(
    "SELECT public.send_recovery_alert('g5room', 'phrase', 'pending') as id",
  );

  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [otherId]);
  await asUser(db, otherId);

  const { rows: cancelRows } = await db.query(
    "SELECT public.cancel_recovery($1) as ok", [alertRows[0].id],
  );
  assert.equal(cancelRows[0].ok, false, "Non-admin cancel must fail");
  await db.close();
});

test("G5: recovery codes still work after cancel_recovery burns phrase", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");

  // Generate recovery codes (flag OFF — works without session).
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = false, enforce_step_up = false");
  await asUser(db, adminId);
  const { rows: genRows } = await db.query("SELECT public.generate_recovery_codes('g5room') as codes");
  const code = genRows[0].codes[0];

  // Create a pending alert directly (send_recovery_alert is revoked from
  // all roles — it's only callable by SECURITY DEFINER functions).
  const { rows: alertRows } = await db.query("RESET ROLE");
  await db.query(`
    INSERT INTO public.polaris_recovery_alerts (room_id, method, status, completes_at)
    VALUES ('g5room', 'phrase', 'pending', now() + interval '24 hours')
    RETURNING id
  `);
  const { rows: aRows } = await db.query("SELECT id FROM public.polaris_recovery_alerts WHERE room_id = 'g5room' AND status = 'pending' LIMIT 1");

  await asUser(db, adminId);
  await db.query("SELECT public.cancel_recovery($1)", [aRows[0].id]);

  // Recovery code should still work — it uses a separate table.
  const recoveryUserId = crypto.randomUUID();
  await db.query("RESET ROLE");
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [recoveryUserId]);
  await asUser(db, recoveryUserId);

  const { rows: useRows } = await db.query(
    "SELECT public.use_recovery_code('g5room', $1) as result", [code],
  );
  assert.equal(useRows[0].result, "g5room", "Recovery code must still work after phrase burned");
  await db.close();
});

// ── G7: Fair rate limits ──

test("G7: check_recovery_rate_limit returns true under the limit", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.check_recovery_rate_limit('g5room', 'phrase') as ok",
  );
  assert.equal(rows[0].ok, true, "Under the limit should return true");
  await db.close();
});

test("G7: check_recovery_rate_limit returns false after 10 per-account attempts", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);

  // Insert 10 failed phrase attempts for this user.
  for (let i = 0; i < 10; i++) {
    await db.query(`
      INSERT INTO public.auth_attempts (room_id, user_id, method)
      VALUES ('g5room', '${adminId}', 'phrase')
    `);
  }

  await asUser(db, adminId);
  const { rows } = await db.query(
    "SELECT public.check_recovery_rate_limit('g5room', 'phrase') as ok",
  );
  assert.equal(rows[0].ok, false, "10 per-account attempts should trip the limit");
  await db.close();
});

test("G7: per-account limit is per-method (code attempts don't block phrase)", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);

  // Insert 10 code attempts.
  for (let i = 0; i < 10; i++) {
    await db.query(`
      INSERT INTO public.auth_attempts (room_id, user_id, method)
      VALUES ('g5room', '${adminId}', 'code')
    `);
  }

  await asUser(db, adminId);
  // Phrase should still be allowed (separate counter).
  const { rows } = await db.query(
    "SELECT public.check_recovery_rate_limit('g5room', 'phrase') as ok",
  );
  assert.equal(rows[0].ok, true, "Code attempts should not block phrase");
  await db.close();
});

// ── G7: use_recovery_code revoked from anon ──

test("G7: anon cannot call use_recovery_code", async () => {
  const db = await createG5G7Db();
  // Check the grant.
  const { rows } = await db.query(`
    SELECT has_function_privilege('anon', 'public.use_recovery_code(text, text)', 'EXECUTE') as can_exec
  `);
  assert.equal(rows[0].can_exec, false, "anon must not have EXECUTE on use_recovery_code");
  await db.close();
});

test("G7: authenticated can still call use_recovery_code", async () => {
  const db = await createG5G7Db();
  const { rows } = await db.query(`
    SELECT has_function_privilege('authenticated', 'public.use_recovery_code(text, text)', 'EXECUTE') as can_exec
  `);
  assert.equal(rows[0].can_exec, true, "authenticated must still have EXECUTE");
  await db.close();
});

// ── G7: start_phrase_recovery dropped ──

test("G7: start_phrase_recovery is dropped", async () => {
  const db = await createG5G7Db();
  const { rows } = await db.query(`
    SELECT count(*) as cnt FROM pg_proc WHERE proname = 'start_phrase_recovery'
  `);
  assert.equal(rows[0].cnt, 0, "start_phrase_recovery must be dropped");
  await db.close();
});

test("G7: reclaim_admin exists (replaces start_phrase_recovery)", async () => {
  const db = await createG5G7Db();
  const { rows } = await db.query(`
    SELECT count(*) as cnt FROM pg_proc WHERE proname = 'reclaim_admin'
  `);
  assert.ok(rows[0].cnt > 0, "reclaim_admin must exist");
  await db.close();
});

// ── G7: reclaim_admin with flag ON creates only one pending (G5) ──

test("G5+G7: reclaim_admin with flag ON creates pending, second call doesn't duplicate", async () => {
  const db = await createG5G7Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");
  await asUser(db, adminId);

  // First call with correct phrase — creates pending (returns NULL).
  const { rows: r1 } = await db.query(
    "SELECT public.reclaim_admin('g5room', $1, NULL) as result", [TEST_RECOVERY],
  );
  assert.equal(r1[0].result, null, "First call should return NULL (pending)");

  // Second call — should NOT create a duplicate (G5 unique index).
  const { rows: r2 } = await db.query(
    "SELECT public.reclaim_admin('g5room', $1, NULL) as result", [TEST_RECOVERY],
  );
  assert.equal(r2[0].result, null, "Second call also returns NULL (still pending)");

  // Only one pending alert should exist.
  const { rows: alertRows } = await db.query(
    "SELECT count(*) as cnt FROM public.polaris_recovery_alerts WHERE room_id = 'g5room' AND status = 'pending'",
  );
  assert.equal(alertRows[0].cnt, 1, "Only one pending alert should exist");
  await db.close();
});

// ── Static checks ──

test("G5+G7: auth_attempts has method column", async () => {
  const db = await createG5G7Db();
  const { rows } = await db.query(`
    SELECT count(*) as cnt FROM information_schema.columns
    WHERE table_name = 'auth_attempts' AND column_name = 'method'
  `);
  assert.equal(rows[0].cnt, 1, "auth_attempts must have method column");
  await db.close();
});

test("G5+G7: types.ts does not declare start_phrase_recovery", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../src/integrations/supabase/types.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(src, /start_phrase_recovery/,
    "types.ts must not declare start_phrase_recovery");
});

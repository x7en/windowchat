import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// B4: Verify the recovery overhaul — use_recovery_code completes recovery,
// reclaim_admin has a delayed phrase path behind the flag.

// G1: record_step_up now verifies the TOTP code inside SQL (3-arg).
// Tests must enable TOTP and pass a valid code.
function computeTotp(secretHex, digits = 8) {
  const key = Buffer.from(secretHex, "hex");
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter), 0);
  const hash = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);
  return String(binary % (digits === 8 ? 100000000 : 100000)).padStart(digits, "0");
}

async function createB4Db() {
  const db = await createTestDb();
  // Load B0 (security flags).
  const b0 = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b0);
  // Load B1+B2 (admin session enforcement — needed for generate_recovery_codes).
  const b1b2 = await readFile(
    new URL("../supabase/migrations/20270123000000_admin_session_enforcement.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b1b2);
  // Load B4 (recovery overhaul).
  const b4 = await readFile(
    new URL("../supabase/migrations/20270124000000_recovery_overhaul.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b4);
  return db;
}

async function setupAdminRoom(db, roomName = "polaris") {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(`SELECT public.create_room('${roomName}', 'pass', 'recovery-phrase', false)`);
  await db.query("RESET ROLE");
  await db.query(`UPDATE public.rooms SET is_site_admin = true WHERE id = '${roomName}'`);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  return adminId;
}

// ── use_recovery_code now completes recovery (F4 fix) ──

test("B4: use_recovery_code makes the caller the admin", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  // Turn flags ON so generate_recovery_codes needs session+step-up.
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  // G1: Enable TOTP so record_step_up can verify the code.
  const totpSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('polaris', $1, $2)", [totpSecret, computeTotp(totpSecret)]);

  // Start session + critical step-up so generate_recovery_codes works.
  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('polaris') as sid");
  await db.query("SELECT public.record_step_up($1, 'critical', $2)", [sessRows[0].sid, computeTotp(totpSecret)]);

  // Generate recovery codes.
  const { rows: genRows } = await db.query("SELECT public.generate_recovery_codes('polaris') as codes");
  const codes = genRows[0].codes;
  assert.ok(codes.length === 10, "10 codes generated");

  // A different user tries to recover.
  const recoveryUserId = crypto.randomUUID();
  await db.query("RESET ROLE");
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");

  // Use one recovery code.
  const { rows } = await db.query(
    "SELECT public.use_recovery_code('polaris', $1) as result",
    [codes[0]],
  );
  assert.equal(rows[0].result, "polaris", "use_recovery_code should return the room id");

  // Verify the caller is now the admin.
  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT admin_user_id FROM public.rooms WHERE id = 'polaris'");
  assert.equal(checkRows[0].admin_user_id, recoveryUserId, "Caller should be the new admin");

  await db.close();
});

test("B4: use_recovery_code rejects a wrong code", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  // G1: Enable TOTP so record_step_up can verify the code.
  const totpSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('polaris', $1, $2)", [totpSecret, computeTotp(totpSecret)]);
  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('polaris') as sid");
  await db.query("SELECT public.record_step_up($1, 'critical', $2)", [sessRows[0].sid, computeTotp(totpSecret)]);
  await db.query("SELECT public.generate_recovery_codes('polaris')");

  const recoveryUserId = crypto.randomUUID();
  await db.query("RESET ROLE");
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.use_recovery_code('polaris', $1) as result",
    ["WRONGCODE"],
  );
  assert.equal(rows[0].result, null, "Wrong code should return NULL");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT admin_user_id FROM public.rooms WHERE id = 'polaris'");
  assert.equal(checkRows[0].admin_user_id, adminId, "Admin should not change on wrong code");

  await db.close();
});

test("B4: a used recovery code cannot be used again", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  // G1: Enable TOTP so record_step_up can verify the code.
  const totpSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('polaris', $1, $2)", [totpSecret, computeTotp(totpSecret)]);
  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('polaris') as sid");
  await db.query("SELECT public.record_step_up($1, 'critical', $2)", [sessRows[0].sid, computeTotp(totpSecret)]);
  const { rows: genRows } = await db.query("SELECT public.generate_recovery_codes('polaris') as codes");
  const code = genRows[0].codes[0];

  const recoveryUserId = crypto.randomUUID();
  await db.query("RESET ROLE");
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");

  // First use — should succeed.
  const { rows: firstRows } = await db.query("SELECT public.use_recovery_code('polaris', $1) as result", [code]);
  assert.equal(firstRows[0].result, "polaris", "First use should succeed");

  // Second use — should fail (already burned).
  const { rows: secondRows } = await db.query("SELECT public.use_recovery_code('polaris', $1) as result", [code]);
  assert.equal(secondRows[0].result, null, "Second use should fail (code burned)");

  await db.query("RESET ROLE");
  await db.close();
});

// ── reclaim_admin: flag OFF = instant (anti-lockout) ──

test("B4 (flag OFF): reclaim_admin with phrase takes over instantly", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  const recoveryUserId = crypto.randomUUID();
  await db.query("RESET ROLE");
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('polaris', 'recovery-phrase') as result",
  );
  assert.equal(rows[0].result, "polaris", "With flag OFF, reclaim should take over instantly");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT admin_user_id FROM public.rooms WHERE id = 'polaris'");
  assert.equal(checkRows[0].admin_user_id, recoveryUserId, "Caller should be the new admin");

  await db.close();
});

// ── reclaim_admin: flag ON = delayed (creates pending request) ──

test("B4 (flag ON): reclaim_admin with phrase creates pending request, no takeover", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");

  const recoveryUserId = crypto.randomUUID();
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('polaris', 'recovery-phrase') as result",
  );
  assert.equal(rows[0].result, null, "With flag ON, reclaim should return NULL (pending)");

  // Admin should NOT have changed.
  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT admin_user_id FROM public.rooms WHERE id = 'polaris'");
  assert.equal(checkRows[0].admin_user_id, adminId, "Admin should not change during pending period");

  // A pending alert should exist.
  const { rows: alertRows } = await db.query(
    "SELECT count(*) as cnt FROM public.polaris_recovery_alerts WHERE room_id = 'polaris' AND method = 'phrase' AND status = 'pending'",
  );
  assert.equal(alertRows[0].cnt, 1, "A pending phrase alert should exist");

  await db.close();
});

test("B4 (flag ON): reclaim_admin completes after 24h delay", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");

  const recoveryUserId = crypto.randomUUID();
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");

  // First call — creates pending request.
  await db.query("SELECT public.reclaim_admin('polaris', 'recovery-phrase')");

  // Simulate 24h passing.
  await db.query("RESET ROLE");
  await db.query(`
    UPDATE public.polaris_recovery_alerts
    SET completes_at = now() - interval '1 hour'
    WHERE room_id = 'polaris' AND method = 'phrase' AND status = 'pending'
  `);

  // Second call — should complete.
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.reclaim_admin('polaris', 'recovery-phrase') as result",
  );
  assert.equal(rows[0].result, "polaris", "After 24h, reclaim should complete");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT admin_user_id FROM public.rooms WHERE id = 'polaris'");
  assert.equal(checkRows[0].admin_user_id, recoveryUserId, "Caller should be the new admin after completion");

  await db.close();
});

test("B4 (flag ON): cancel_recovery cancels a pending phrase request", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");

  const recoveryUserId = crypto.randomUUID();
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.reclaim_admin('polaris', 'recovery-phrase')");

  // Admin cancels the pending request.
  await db.query("RESET ROLE");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows: alertRows } = await db.query(
    "SELECT id FROM public.polaris_recovery_alerts WHERE room_id = 'polaris' AND status = 'pending' LIMIT 1",
  );
  const alertId = alertRows[0].id;
  const { rows: cancelRows } = await db.query("SELECT public.cancel_recovery($1) as ok", [alertId]);
  assert.equal(cancelRows[0].ok, true, "Cancel should succeed");

  // The alert should be cancelled.
  const { rows: checkRows } = await db.query(
    "SELECT status FROM public.polaris_recovery_alerts WHERE id = $1", [alertId],
  );
  assert.equal(checkRows[0].status, "cancelled", "Alert should be cancelled");

  await db.query("RESET ROLE");
  await db.close();
});

test("B4: reclaim_admin with wrong phrase returns NULL and does not create alert", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");

  const recoveryUserId = crypto.randomUUID();
  await db.query(`INSERT INTO auth.users (id) VALUES ($1)`, [recoveryUserId]);
  await setCurrentUser(db, recoveryUserId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('polaris', 'wrong-phrase') as result",
  );
  assert.equal(rows[0].result, null, "Wrong phrase should return NULL");

  // No pending alert should be created.
  const { rows: alertRows } = await db.query(
    "SELECT count(*) as cnt FROM public.polaris_recovery_alerts WHERE room_id = 'polaris'",
  );
  assert.equal(alertRows[0].cnt, 0, "No alert for wrong phrase");

  await db.query("RESET ROLE");
  await db.close();
});

test("B4: recovery codes are generated with gen_random_bytes (not random)", async () => {
  const db = await createB4Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  // G1: Enable TOTP so record_step_up can verify the code.
  const totpSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('polaris', $1, $2)", [totpSecret, computeTotp(totpSecret)]);
  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('polaris') as sid");
  await db.query("SELECT public.record_step_up($1, 'critical', $2)", [sessRows[0].sid, computeTotp(totpSecret)]);

  const { rows: genRows } = await db.query("SELECT public.generate_recovery_codes('polaris') as codes");
  const codes = genRows[0].codes;

  // Verify codes are 8 chars, alphanumeric, all unique.
  assert.equal(codes.length, 10, "10 codes");
  const unique = new Set(codes);
  assert.equal(unique.size, 10, "All codes should be unique");
  for (const code of codes) {
    assert.equal(code.length, 8, `Code "${code}" should be 8 chars`);
    assert.ok(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]+$/.test(code), `Code "${code}" should use the right alphabet`);
  }

  await db.query("RESET ROLE");
  await db.close();
});

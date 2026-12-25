import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser, TEST_RECOVERY } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// G1: record_step_up now verifies the TOTP code inside SQL (3-arg, replay-
// protected). Seven admin actions get session/step-up enforcement.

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

async function createG1Db() {
  const db = await createTestDb();
  // Load B0 (security flags).
  const b0 = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b0);
  // Load B1+B2 (admin session enforcement — has_active_admin_session, has_step_up).
  const b1b2 = await readFile(
    new URL("../supabase/migrations/20270123000000_admin_session_enforcement.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b1b2);
  // Load G1 (record_step_up code verification + admin action guards).
  const g1 = await readFile(
    new URL("../supabase/migrations/20270126000000_record_step_up_code_verify.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g1);
  return db;
}

async function setupAdminRoom(db, roomName = "g1room") {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(
    `SELECT public.create_room('${roomName}', 'pass', '${TEST_RECOVERY}', false)`,
  );
  await db.query("RESET ROLE");
  await db.query(
    `UPDATE public.rooms SET is_site_admin = true WHERE id = '${roomName}'`,
  );
  return adminId;
}

async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
}

/** Enable TOTP + start session + record critical step-up. Returns { secret, sessionId }. */
async function setupFullAuth(db, roomName) {
  const adminId = await setupAdminRoom(db, roomName);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  // Start session first (enable_room_totp needs an active session when flag is ON).
  const { rows: sessRows } = await db.query(`SELECT public.start_admin_session('${roomName}') as sid`);

  // Enable TOTP (requires active session, but no step-up — initial setup).
  const secret = crypto.randomBytes(20).toString("hex");
  await db.query(`SELECT public.enable_room_totp('${roomName}', $1, $2)`, [secret, computeTotp(secret)]);

  // Record critical step-up (requires TOTP + valid code).
  await db.query("SELECT public.record_step_up($1, 'critical', $2)", [sessRows[0].sid, computeTotp(secret)]);
  return { adminId, secret, sessionId: sessRows[0].sid };
}

// ── record_step_up verifies the code ──

test("G1: record_step_up rejects a wrong code", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g1room', $1, $2)", [secret, computeTotp(secret)]);

  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('g1room') as sid");
  const { rows } = await db.query(
    "SELECT public.record_step_up($1, 'critical', $2) as ok",
    [sessRows[0].sid, "00000000"],
  );
  assert.equal(rows[0].ok, false, "Wrong code must not record step-up");
  await db.close();
});

test("G1: record_step_up accepts a correct code", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g1room', $1, $2)", [secret, computeTotp(secret)]);

  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('g1room') as sid");
  const { rows } = await db.query(
    "SELECT public.record_step_up($1, 'critical', $2) as ok",
    [sessRows[0].sid, computeTotp(secret)],
  );
  assert.equal(rows[0].ok, true, "Correct code must record step-up");
  await db.close();
});

test("G1: record_step_up rejects NULL code", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g1room', $1, $2)", [secret, computeTotp(secret)]);

  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('g1room') as sid");
  const { rows } = await db.query(
    "SELECT public.record_step_up($1, 'critical', $2) as ok",
    [sessRows[0].sid, null],
  );
  assert.equal(rows[0].ok, false, "NULL code must not record step-up");
  await db.close();
});

test("G1: record_step_up rejects when room has no TOTP", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('g1room') as sid");
  const { rows } = await db.query(
    "SELECT public.record_step_up($1, 'critical', $2) as ok",
    [sessRows[0].sid, "12345678"],
  );
  assert.equal(rows[0].ok, false, "No TOTP secret → step-up must fail");
  await db.close();
});

// ── Admin action guards (flags ON) ──

test("G1 (flag ON): kick_room_member refused without session+step-up", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  // No session started — kick must fail.
  const { rows } = await db.query(
    "SELECT public.kick_room_member('g1room', $1) as ok",
    [crypto.randomUUID()],
  );
  assert.equal(rows[0].ok, false, "Without session+step-up, kick must fail");
  await db.close();
});

test("G1 (flag ON): kick_room_member works with session+step-up", async () => {
  const db = await createG1Db();
  const { adminId } = await setupFullAuth(db, "g1room");

  // Add a member to kick.
  const memberId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [memberId]);
  await db.query("RESET ROLE");
  await db.query(`INSERT INTO public.room_members (room_id, user_id) VALUES ('g1room', $1)`, [memberId]);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.kick_room_member('g1room', $1) as ok",
    [memberId],
  );
  assert.equal(rows[0].ok, true, "With session+step-up, kick must work");
  await db.close();
});

test("G1 (flag ON): unban_room_ip refused without session+step-up", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.unban_room_ip('g1room', $1) as ok",
    ["somehash"],
  );
  assert.equal(rows[0].ok, false, "Without session+step-up, unban must fail");
  await db.close();
});

test("G1 (flag ON): distribute_key_packages refused without critical step-up", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  // Start session but only sensitive step-up (not critical).
  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g1room', $1, $2)", [secret, computeTotp(secret)]);
  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('g1room') as sid");
  await db.query("SELECT public.record_step_up($1, 'sensitive', $2)", [sessRows[0].sid, computeTotp(secret)]);

  const { rows } = await db.query(
    "SELECT public.distribute_key_packages('g1room', 'msg', 'v1', 'ephemeral', '[]'::jsonb) as id",
  );
  assert.equal(rows[0].id, null, "Without critical step-up, distribute must fail");
  await db.close();
});

test("G1 (flag ON): distribute_key_packages works with critical step-up", async () => {
  const db = await createG1Db();
  const { adminId } = await setupFullAuth(db, "g1room");

  const { rows } = await db.query(
    "SELECT public.distribute_key_packages('g1room', 'msg', 'v1', 'ephemeral', '[]'::jsonb) as id",
  );
  assert.ok(rows[0].id, "With critical step-up, distribute must work");
  await db.close();
});

test("G1 (flag ON): rotate_message_content refused without session+step-up", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.rotate_message_content('g1room', '[]'::jsonb) as count",
  );
  assert.equal(rows[0].count, 0, "Without session+step-up, rotate must fail");
  await db.close();
});

test("G1 (flag ON): confirm_recovery_codes_saved refused without session", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true");
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.confirm_recovery_codes_saved('g1room', 'wrongcode') as ok",
  );
  assert.equal(rows[0].ok, false, "Without session, confirm must fail");
  await db.close();
});

test("G1 (flag ON): disable_room_totp refused without critical step-up", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g1room', $1, $2)", [secret, computeTotp(secret)]);

  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  // No session started — disable must fail.
  const { rows } = await db.query(
    "SELECT public.disable_room_totp('g1room', $1) as ok",
    [computeTotp(secret)],
  );
  assert.equal(rows[0].ok, false, "Without session+step-up, disable must fail");
  await db.close();
});

test("G1 (flag ON): disable_room_totp works with critical step-up", async () => {
  const db = await createG1Db();
  const { adminId, secret } = await setupFullAuth(db, "g1room");

  // Reset last_totp_step so the next verify_totp_code call isn't blocked
  // by replay protection (in real usage, the admin enters a fresh code
  // in a new 30-second window for the disable action).
  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g1room'");
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.disable_room_totp('g1room', $1) as ok",
    [computeTotp(secret)],
  );
  assert.equal(rows[0].ok, true, "With critical step-up, disable must work");
  await db.close();
});

// ── Flags OFF: everything works as before (anti-lockout) ──

test("G1 (flag OFF): kick_room_member works without session", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const memberId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [memberId]);
  await db.query("RESET ROLE");
  await db.query(`INSERT INTO public.room_members (room_id, user_id) VALUES ('g1room', $1)`, [memberId]);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.kick_room_member('g1room', $1) as ok",
    [memberId],
  );
  assert.equal(rows[0].ok, true, "Flag OFF → kick works without session");
  await db.close();
});

test("G1 (flag OFF): record_step_up still requires a valid code", async () => {
  const db = await createG1Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g1room', $1, $2)", [secret, computeTotp(secret)]);

  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('g1room') as sid");
  // Even with flags OFF, the code must be valid (replay-protected).
  const { rows: badRows } = await db.query(
    "SELECT public.record_step_up($1, 'critical', $2) as ok",
    [sessRows[0].sid, "00000000"],
  );
  assert.equal(badRows[0].ok, false, "Wrong code always fails");

  const { rows: goodRows } = await db.query(
    "SELECT public.record_step_up($1, 'critical', $2) as ok",
    [sessRows[0].sid, computeTotp(secret)],
  );
  assert.equal(goodRows[0].ok, true, "Correct code works");
  await db.close();
});

// ── Static checks ──

test("G1: old 2-arg record_step_up is dropped", async () => {
  const db = await createG1Db();
  // The function must have 3 args, not 2.
  const { rows } = await db.query(`
    SELECT pg_get_function_arguments('public.record_step_up'::regproc) as args
  `);
  assert.match(rows[0].args, /p_code/, "record_step_up must have p_code parameter");
  await db.close();
});

test("G1: frontend passes code to record_step_up (not verify_totp_code separately)", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../src/lib/roomAdmin.functions.ts", import.meta.url),
    "utf8",
  );

  // Find adminVerifyStepUp handler.
  const fnStart = src.indexOf("adminVerifyStepUp");
  assert.ok(fnStart > 0, "adminVerifyStepUp must exist");

  // Must pass p_code to record_step_up.
  assert.match(src, /record_step_up[\s\S]*p_code/, "record_step_up must receive p_code");

  // Must NOT fetch totp_secret client-side anymore.
  const fnBlock = src.slice(fnStart, src.indexOf("export const adminCheckStepUp", fnStart));
  assert.doesNotMatch(fnBlock, /select\(["']totp_secret/,
    "adminVerifyStepUp must not fetch totp_secret client-side");
});

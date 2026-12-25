// Batch 7 part 2 tests: H-4 recovery codes + O-2/O-3 sessions.
// Tests the DB functions directly via PGlite.

import { test } from "node:test";
import { strict as assert } from "node:assert";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";

// G1: record_step_up now verifies the TOTP code inside SQL (3-arg).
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

async function setupUser(db, userId, displayName) {
  await db.query(`INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [userId]);
  await db.query(
    `INSERT INTO profiles (user_id, display_name) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`,
    [userId, displayName],
  );
}

async function setupRoom(db, adminId, roomCode, recoveryPhrase = null) {
  const roomId = `room-${crypto.randomUUID()}`;
  const recoveryHash = recoveryPhrase
    ? await db.query(
        "SELECT extensions.crypt($1, extensions.gen_salt('bf', 10)) AS h",
        [recoveryPhrase],
      ).then((r) => r.rows[0].h)
    : null;
  await db.query(
    `INSERT INTO rooms (id, name, room_code, admin_user_id, created_by, password_hash, encryption_enabled, was_ever_encrypted${recoveryHash ? ", admin_recovery_hash" : ""})
     VALUES ($1, 'Test', $2, $3::uuid, $3::uuid, 'dummyhash', false, false${recoveryHash ? ", $4" : ""})`,
    recoveryHash ? [roomId, roomCode, adminId, recoveryHash] : [roomId, roomCode, adminId],
  );
  return roomId;
}

// ── H-4: Recovery codes ────────────────────────────────────────────

test("H-4: generate_recovery_codes returns 10 codes and resets confirmed flag", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-rc");
  const roomId = await setupRoom(db, adminId, "TSTRC1");

  // Set confirmed=true first to verify it gets reset
  await db.query("UPDATE rooms SET recovery_codes_confirmed = true WHERE id = $1", [roomId]);

  await setCurrentUser(db, adminId);
  const { rows } = await db.query("SELECT public.generate_recovery_codes($1) AS codes", [roomId]);
  assert.equal(rows[0].codes.length, 10, "Should return 10 codes");
  assert.ok(rows[0].codes.every((c) => c.length === 8), "Each code should be 8 chars");

  // Confirmed flag should be reset to false
  const { rows: r2 } = await db.query(
    "SELECT recovery_codes_confirmed FROM rooms WHERE id = $1",
    [roomId],
  );
  assert.equal(r2[0].recovery_codes_confirmed, false);

  // 10 hashed codes should be stored
  const { rows: r3 } = await db.query(
    "SELECT count(*) AS n FROM polaris_recovery_codes WHERE room_id = $1 AND used_at IS NULL",
    [roomId],
  );
  assert.equal(Number(r3[0].n), 10);
});

test("H-4: confirm_recovery_codes_saved accepts a valid code and sets confirmed", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-confirm");
  const roomId = await setupRoom(db, adminId, "TSTRC2");

  await setCurrentUser(db, adminId);
  const { rows } = await db.query("SELECT public.generate_recovery_codes($1) AS codes", [roomId]);
  const code = rows[0].codes[0];

  const r = await db.query("SELECT public.confirm_recovery_codes_saved($1, $2) AS ok", [
    roomId,
    code,
  ]);
  assert.equal(r.rows[0].ok, true);

  // The code should NOT be consumed (still unused)
  const { rows: r2 } = await db.query(
    "SELECT count(*) AS n FROM polaris_recovery_codes WHERE room_id = $1 AND used_at IS NULL",
    [roomId],
  );
  assert.equal(Number(r2[0].n), 10, "Code should not be consumed by confirmation");

  // Confirmed flag should be true
  const { rows: r3 } = await db.query(
    "SELECT recovery_codes_confirmed FROM rooms WHERE id = $1",
    [roomId],
  );
  assert.equal(r3[0].recovery_codes_confirmed, true);
});

test("H-4: use_recovery_code works and marks code as used", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-use");
  const roomId = await setupRoom(db, adminId, "TSTRC3");

  await setCurrentUser(db, adminId);
  const { rows } = await db.query("SELECT public.generate_recovery_codes($1) AS codes", [roomId]);
  const code = rows[0].codes[0];

  // Use the code (doesn't need admin auth — recovery path)
  const r = await db.query("SELECT public.use_recovery_code($1, $2) AS result", [roomId, code]);
  assert.equal(r.rows[0].result, roomId, "Should return the room ID");

  // Same code should NOT work again (replay)
  const r2 = await db.query("SELECT public.use_recovery_code($1, $2) AS result", [roomId, code]);
  assert.equal(r2.rows[0].result, null, "Reused code should be rejected");

  // 9 unused codes should remain
  const { rows: r3 } = await db.query(
    "SELECT count(*) AS n FROM polaris_recovery_codes WHERE room_id = $1 AND used_at IS NULL",
    [roomId],
  );
  assert.equal(Number(r3[0].n), 9);

  // An alert should be recorded
  const { rows: r4 } = await db.query(
    "SELECT count(*) AS n FROM polaris_recovery_alerts WHERE room_id = $1 AND method = 'code'",
    [roomId],
  );
  assert.equal(Number(r4[0].n), 1);
});

test("H-4: start_phrase_recovery creates a 24h pending alert", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-phrase");
  const roomId = await setupRoom(db, adminId, "TSTRC4", "my-secret-phrase-123");

  const r = await db.query("SELECT public.start_phrase_recovery($1, $2) AS alert_id", [
    roomId,
    "my-secret-phrase-123",
  ]);
  assert.ok(r.rows[0].alert_id, "Should return an alert UUID");

  // Wrong phrase should return null
  const r2 = await db.query("SELECT public.start_phrase_recovery($1, $2) AS alert_id", [
    roomId,
    "wrong-phrase",
  ]);
  assert.equal(r2.rows[0].alert_id, null);

  // Alert should be pending with 24h delay
  const { rows: alerts } = await db.query(
    "SELECT status, completes_at FROM polaris_recovery_alerts WHERE id = $1::uuid",
    [r.rows[0].alert_id],
  );
  assert.equal(alerts[0].status, "pending");
  assert.ok(alerts[0].completes_at, "Phrase recovery should have a completes_at time");
});

test("H-4: cancel_recovery cancels a pending alert", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-cancel");
  const roomId = await setupRoom(db, adminId, "TSTRC5", "my-secret-phrase-456");

  const r = await db.query("SELECT public.start_phrase_recovery($1, $2) AS alert_id", [
    roomId,
    "my-secret-phrase-456",
  ]);
  const alertId = r.rows[0].alert_id;

  await setCurrentUser(db, adminId);
  const r2 = await db.query("SELECT public.cancel_recovery($1::uuid) AS ok", [alertId]);
  assert.equal(r2.rows[0].ok, true);

  const { rows: alerts } = await db.query(
    "SELECT status FROM polaris_recovery_alerts WHERE id = $1::uuid",
    [alertId],
  );
  assert.equal(alerts[0].status, "cancelled");
});

// ── O-2: Admin sessions ────────────────────────────────────────────

test("O-2: start_admin_session returns a session UUID", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-session");
  const roomId = await setupRoom(db, adminId, "TSTSES1");

  await setCurrentUser(db, adminId);
  const r = await db.query("SELECT public.start_admin_session($1) AS session_id", [roomId]);
  assert.ok(r.rows[0].session_id, "Should return a session UUID");
});

test("O-2: touch_admin_session returns 'active' for a fresh session", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-touch");
  const roomId = await setupRoom(db, adminId, "TSTSES2");

  await setCurrentUser(db, adminId);
  const r = await db.query("SELECT public.start_admin_session($1) AS session_id", [roomId]);
  const sessionId = r.rows[0].session_id;

  const r2 = await db.query("SELECT public.touch_admin_session($1::uuid) AS status", [sessionId]);
  assert.equal(r2.rows[0].status, "active");
});

test("O-2: end_admin_session ends the session", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-end");
  const roomId = await setupRoom(db, adminId, "TSTSES3");

  await setCurrentUser(db, adminId);
  const r = await db.query("SELECT public.start_admin_session($1) AS session_id", [roomId]);
  const sessionId = r.rows[0].session_id;

  const r2 = await db.query("SELECT public.end_admin_session($1::uuid) AS ok", [sessionId]);
  assert.equal(r2.rows[0].ok, true);

  const r3 = await db.query("SELECT public.touch_admin_session($1::uuid) AS status", [sessionId]);
  assert.equal(r3.rows[0].status, "ended");
});

test("O-3: record_step_up and check_step_up work for sensitive tier", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-stepup");
  const roomId = await setupRoom(db, adminId, "TSTSES4");

  await setCurrentUser(db, adminId);
  // G1: Enable TOTP so record_step_up can verify the code.
  const totpSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp($1, $2, $3)", [roomId, totpSecret, computeTotp(totpSecret)]);
  const r = await db.query("SELECT public.start_admin_session($1) AS session_id", [roomId]);
  const sessionId = r.rows[0].session_id;

  // Before step-up, check should return false
  const r2 = await db.query("SELECT public.check_step_up($1::uuid, 'sensitive') AS ok", [
    sessionId,
  ]);
  assert.equal(r2.rows[0].ok, false);

  // Record step-up
  const r3 = await db.query("SELECT public.record_step_up($1::uuid, 'sensitive', $2) AS ok", [
    sessionId, computeTotp(totpSecret),
  ]);
  assert.equal(r3.rows[0].ok, true);

  // After step-up, check should return true
  const r4 = await db.query("SELECT public.check_step_up($1::uuid, 'sensitive') AS ok", [
    sessionId,
  ]);
  assert.equal(r4.rows[0].ok, true);
});

test("O-3: critical step-up is separate from sensitive", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await setupUser(db, adminId, "admin-critical");
  const roomId = await setupRoom(db, adminId, "TSTSES5");

  await setCurrentUser(db, adminId);
  // G1: Enable TOTP so record_step_up can verify the code.
  const totpSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp($1, $2, $3)", [roomId, totpSecret, computeTotp(totpSecret)]);
  const r = await db.query("SELECT public.start_admin_session($1) AS session_id", [roomId]);
  const sessionId = r.rows[0].session_id;

  // Record sensitive step-up only
  await db.query("SELECT public.record_step_up($1::uuid, 'sensitive', $2) AS ok", [sessionId, computeTotp(totpSecret)]);

  // Critical check should still be false
  const r2 = await db.query("SELECT public.check_step_up($1::uuid, 'critical') AS ok", [
    sessionId,
  ]);
  assert.equal(r2.rows[0].ok, false, "Critical should not be satisfied by sensitive step-up");

  // Record critical step-up (reset replay step first — same 30s window)
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = $1", [roomId]);
  await db.query("SELECT public.record_step_up($1::uuid, 'critical', $2) AS ok", [sessionId, computeTotp(totpSecret)]);

  // Now critical should be true
  const r3 = await db.query("SELECT public.check_step_up($1::uuid, 'critical') AS ok", [
    sessionId,
  ]);
  assert.equal(r3.rows[0].ok, true);
});

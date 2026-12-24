import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";

// D7: Verify the F12 finding — enable_room_totp and enable_identity_totp
// do NOT require a code from the existing secret when replacing it.
// An open or stolen admin session can swap in a new authenticator.
//
// The fix (B3) is in Batch B. This test documents the current behavior
// so B3 can verify the fix: after B3, tests 1 and 2 below should FAIL
// (the replacement should be refused without the current code).

function computeTotp(secretHex, digits = 8, stepOffset = 0) {
  const key = Buffer.from(secretHex, "hex");
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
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

// ── F12 verification: replacement does not require the current code ──

test("D7/F12: enable_room_totp can replace an existing secret WITHOUT the current code", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  // Create a room and enable Key B (totp_secret).
  await db.query("SELECT public.create_room('f12-room', 'pass', 'recovery-phrase', false)");
  const oldSecret = crypto.randomBytes(20).toString("hex");
  const oldCode = computeTotp(oldSecret, 8);
  await db.query("SELECT public.enable_room_totp('f12-room', $1, $2)", [oldSecret, oldCode]);

  // Now replace with a NEW secret — using only the NEW code, NOT the old one.
  const newSecret = crypto.randomBytes(20).toString("hex");
  const newCode = computeTotp(newSecret, 8);
  const { rows } = await db.query(
    "SELECT public.enable_room_totp('f12-room', $1, $2) as ok",
    [newSecret, newCode],
  );
  // F12: this SUCCEEDS — the old code was never checked. This is the vulnerability.
  assert.equal(rows[0].ok, true, "F12: replacement succeeds without current code (vulnerability confirmed)");

  // Verify the secret was actually replaced (query as owner — we're checking
  // state, not testing permissions here).
  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query(
    "SELECT totp_secret FROM public.rooms WHERE id = 'f12-room'",
  );
  assert.equal(checkRows[0].totp_secret, newSecret, "Secret was replaced");

  await db.close();
});

test("D7/F12: enable_identity_totp can replace an existing secret WITHOUT the current code", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('f12-id-room', 'pass', 'recovery-phrase', false)");
  const oldSecret = crypto.randomBytes(20).toString("hex");
  const oldCode = computeTotp(oldSecret, 5);
  await db.query("SELECT public.enable_identity_totp('f12-id-room', $1, $2)", [oldSecret, oldCode]);

  // Replace with a NEW secret — using only the NEW code, NOT the old one.
  const newSecret = crypto.randomBytes(20).toString("hex");
  const newCode = computeTotp(newSecret, 5);
  const { rows } = await db.query(
    "SELECT public.enable_identity_totp('f12-id-room', $1, $2) as ok",
    [newSecret, newCode],
  );
  assert.equal(rows[0].ok, true, "F12: identity replacement succeeds without current code (vulnerability confirmed)");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query(
    "SELECT identity_totp_secret FROM public.rooms WHERE id = 'f12-id-room'",
  );
  assert.equal(checkRows[0].identity_totp_secret, newSecret, "Identity secret was replaced");

  await db.close();
});

// ── Correct behavior: disable DOES require the current code ──

test("D7: disable_room_totp correctly requires the current code", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('disable-room', 'pass', 'recovery-phrase', false)");
  const secret = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secret, 8);
  await db.query("SELECT public.enable_room_totp('disable-room', $1, $2)", [secret, code]);

  // Try to disable with a WRONG code — should fail.
  const { rows: wrongRows } = await db.query(
    "SELECT public.disable_room_totp('disable-room', $1) as ok",
    ["00000000"],
  );
  assert.equal(wrongRows[0].ok, false, "Disable with wrong code must fail");

  // Disable with the CORRECT code — should succeed.
  const { rows: rightRows } = await db.query(
    "SELECT public.disable_room_totp('disable-room', $1) as ok",
    [code],
  );
  assert.equal(rightRows[0].ok, true, "Disable with correct code must succeed");

  await db.query("RESET ROLE");
  await db.close();
});

test("D7: disable_identity_totp correctly requires the current code", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('disable-id-room', 'pass', 'recovery-phrase', false)");
  const secret = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secret, 5);
  await db.query("SELECT public.enable_identity_totp('disable-id-room', $1, $2)", [secret, code]);

  // Try to disable with a WRONG code — should fail.
  const { rows: wrongRows } = await db.query(
    "SELECT public.disable_identity_totp('disable-id-room', $1) as ok",
    ["00000"],
  );
  assert.equal(wrongRows[0].ok, false, "Disable with wrong code must fail");

  // Disable with the CORRECT code — should succeed.
  const { rows: rightRows } = await db.query(
    "SELECT public.disable_identity_totp('disable-id-room', $1) as ok",
    [code],
  );
  assert.equal(rightRows[0].ok, true, "Disable with correct code must succeed");

  await db.query("RESET ROLE");
  await db.close();
});

// ── Non-admin cannot enable/disable TOTP ──

test("D7: non-admin cannot enable_room_totp", async () => {
  const db = await createTestDb();
  const adminId = crypto.randomUUID();
  const strangerId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [strangerId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('admin-room', 'pass', 'recovery-phrase', false)");
  await db.query("RESET ROLE");

  await setCurrentUser(db, strangerId);
  await db.query("SET ROLE authenticated");
  const secret = crypto.randomBytes(20).toString("hex");
  const code = computeTotp(secret, 8);
  const { rows } = await db.query(
    "SELECT public.enable_room_totp('admin-room', $1, $2) as ok",
    [secret, code],
  );
  assert.equal(rows[0].ok, false, "Non-admin must not enable TOTP");
  await db.query("RESET ROLE");
  await db.close();
});

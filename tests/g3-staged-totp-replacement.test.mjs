import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser, TEST_RECOVERY } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// G3: Real staged authenticator replacement — begin (stage new secret)
// then confirm (swap). Old secret stays valid until confirm.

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

async function createG3Db() {
  const db = await createTestDb();
  const b0 = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b0);
  const b1b2 = await readFile(
    new URL("../supabase/migrations/20270123000000_admin_session_enforcement.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b1b2);
  const g1 = await readFile(
    new URL("../supabase/migrations/20270126000000_record_step_up_code_verify.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g1);
  const g3 = await readFile(
    new URL("../supabase/migrations/20270129000000_staged_totp_replacement.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g3);
  return db;
}

async function setupAdminRoom(db) {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(`SELECT public.create_room('g3room', 'pass', '${TEST_RECOVERY}', false)`);
  await db.query("RESET ROLE");
  await db.query(`UPDATE public.rooms SET is_site_admin = true WHERE id = 'g3room'`);
  return adminId;
}

async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
}

// ── begin_totp_replacement ──

test("G3: begin_totp_replacement stages new secret with current code", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  // Enable TOTP first.
  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  // Reset replay step so the next verify works in the same time window.
  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  // Begin replacement with the current code.
  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, $3) as ok",
    [newSecret, computeTotp(newSecret), computeTotp(oldSecret)],
  );
  assert.equal(rows[0].ok, true, "begin should succeed with valid current code");

  // Verify the pending secret is set, old secret is still active.
  await db.query("RESET ROLE");
  const { rows: roomRows } = await db.query("SELECT totp_secret, pending_totp_secret FROM public.rooms WHERE id = 'g3room'");
  assert.equal(roomRows[0].totp_secret, oldSecret, "Old secret must still be active");
  assert.equal(roomRows[0].pending_totp_secret, newSecret, "New secret must be staged");
  await db.close();
});

test("G3: begin_totp_replacement rejects wrong current code", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, $3) as ok",
    [newSecret, computeTotp(newSecret), "00000000"],
  );
  assert.equal(rows[0].ok, false, "Wrong current code must fail");
  await db.close();
});

test("G3: begin_totp_replacement accepts recovery code instead of current code", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);

  // Generate recovery codes (flag OFF).
  await asUser(db, adminId);
  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);
  const { rows: genRows } = await db.query("SELECT public.generate_recovery_codes('g3room') as codes");
  const recoveryCode = genRows[0].codes[0];

  // Reset replay step.
  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, NULL, $3) as ok",
    [newSecret, computeTotp(newSecret), recoveryCode],
  );
  assert.equal(rows[0].ok, true, "Recovery code should work as current-code proof");

  // The recovery code should be burned.
  await db.query("RESET ROLE");
  const { rows: codeRows } = await db.query(
    "SELECT count(*) as burned FROM public.polaris_recovery_codes WHERE room_id = 'g3room' AND used_at IS NOT NULL",
  );
  assert.equal(codeRows[0].burned, 1, "One recovery code must be burned");
  await db.close();
});

test("G3: begin_totp_replacement rejects wrong new code", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, $3) as ok",
    [newSecret, "00000000", computeTotp(oldSecret)],
  );
  assert.equal(rows[0].ok, false, "Wrong new code must fail");
  await db.close();
});

test("G3: begin_totp_replacement rejects when no TOTP exists", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, '12345678') as ok",
    [newSecret, computeTotp(newSecret)],
  );
  assert.equal(rows[0].ok, false, "No existing TOTP → must fail");
  await db.close();
});

// ── confirm_totp_replacement ──

test("G3: confirm_totp_replacement swaps the secret", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  const newSecret = crypto.randomBytes(20).toString("hex");
  await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, $3)",
    [newSecret, computeTotp(newSecret), computeTotp(oldSecret)],
  );

  // Reset replay step again.
  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  // Confirm with the new code.
  const { rows: confirmRows } = await db.query(
    "SELECT public.confirm_totp_replacement('g3room', $1) as ok",
    [computeTotp(newSecret)],
  );
  assert.equal(confirmRows[0].ok, true, "Confirm should succeed");

  // Verify the swap happened.
  await db.query("RESET ROLE");
  const { rows: roomRows } = await db.query("SELECT totp_secret, pending_totp_secret FROM public.rooms WHERE id = 'g3room'");
  assert.equal(roomRows[0].totp_secret, newSecret, "New secret must be active");
  assert.equal(roomRows[0].pending_totp_secret, null, "Pending must be cleared");
  await db.close();
});

test("G3: confirm_totp_replacement rejects wrong code", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  const newSecret = crypto.randomBytes(20).toString("hex");
  await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, $3)",
    [newSecret, computeTotp(newSecret), computeTotp(oldSecret)],
  );

  const { rows } = await db.query(
    "SELECT public.confirm_totp_replacement('g3room', $1) as ok",
    ["00000000"],
  );
  assert.equal(rows[0].ok, false, "Wrong code must fail");
  await db.close();
});

test("G3: confirm without begin returns false", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.confirm_totp_replacement('g3room', $1) as ok",
    ["12345678"],
  );
  assert.equal(rows[0].ok, false, "No pending secret → must fail");
  await db.close();
});

// ── cancel_totp_replacement ──

test("G3: cancel_totp_replacement clears the pending secret", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  const newSecret = crypto.randomBytes(20).toString("hex");
  await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, $3)",
    [newSecret, computeTotp(newSecret), computeTotp(oldSecret)],
  );

  // Cancel.
  const { rows: cancelRows } = await db.query(
    "SELECT public.cancel_totp_replacement('g3room') as ok",
  );
  assert.equal(cancelRows[0].ok, true, "Cancel should succeed");

  // Pending should be cleared, old secret still active.
  await db.query("RESET ROLE");
  const { rows: roomRows } = await db.query("SELECT totp_secret, pending_totp_secret FROM public.rooms WHERE id = 'g3room'");
  assert.equal(roomRows[0].totp_secret, oldSecret, "Old secret must still be active");
  assert.equal(roomRows[0].pending_totp_secret, null, "Pending must be cleared");
  await db.close();
});

// ── Old secret stays valid during staging ──

test("G3: old TOTP secret stays valid after begin (before confirm)", async () => {
  const db = await createG3Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g3room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  const newSecret = crypto.randomBytes(20).toString("hex");
  await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, $3)",
    [newSecret, computeTotp(newSecret), computeTotp(oldSecret)],
  );

  // The old secret should still verify (it's still the active one).
  await db.query("RESET ROLE");
  await db.query("UPDATE public.rooms SET last_totp_step = NULL WHERE id = 'g3room'");
  await asUser(db, adminId);

  const { rows: verifyRows } = await db.query(
    "SELECT public.verify_totp_code($1, $2) as ok",
    [oldSecret, computeTotp(oldSecret)],
  );
  assert.equal(verifyRows[0].ok, true, "Old secret must still be valid during staging");
  await db.close();
});

// ── Non-admin ──

test("G3: begin_totp_replacement rejects non-admin", async () => {
  const db = await createG3Db();
  await setupAdminRoom(db);
  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [otherId]);
  await asUser(db, otherId);

  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.begin_totp_replacement('g3room', $1, $2, '12345678') as ok",
    [newSecret, computeTotp(newSecret)],
  );
  assert.equal(rows[0].ok, false, "Non-admin must not begin replacement");
  await db.close();
});

// ── Static checks ──

test("G3: staging columns exist", async () => {
  const db = await createG3Db();
  const { rows } = await db.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'rooms' AND column_name IN ('pending_totp_secret', 'pending_identity_totp_secret')
  `);
  assert.equal(rows.length, 2, "Both staging columns must exist");
  await db.close();
});

test("G3: types.ts declares the new functions", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../src/integrations/supabase/types.ts", import.meta.url),
    "utf8",
  );
  assert.match(src, /begin_totp_replacement/, "types.ts must declare begin_totp_replacement");
  assert.match(src, /confirm_totp_replacement/, "types.ts must declare confirm_totp_replacement");
  assert.match(src, /cancel_totp_replacement/, "types.ts must declare cancel_totp_replacement");
});

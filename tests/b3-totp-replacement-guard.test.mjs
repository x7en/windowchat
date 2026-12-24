import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// B3: Verify that the enforce_totp_replacement flag controls whether
// replacing an existing TOTP secret requires the current code.
//
// With the flag OFF: replacement works as before (no current-code check).
// With the flag ON: replacement is refused — the caller must disable first
// (which needs the current code), then enable. Staged replacement.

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

async function createB3Db() {
  const db = await createTestDb();
  // Load B0 (security flags).
  const b0 = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b0);
  // Load B3 (totp replacement guard).
  const b3 = await readFile(
    new URL("../supabase/migrations/20270121000000_totp_replacement_guard.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b3);
  return db;
}

// ── Flag OFF: replacement works as before (F12 still present) ──

test("B3 (flag OFF): enable_room_totp can replace without current code", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('b3-room', 'pass', 'recovery-phrase', false)");
  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('b3-room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  // Replace with a new secret — no current code needed (flag is OFF).
  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.enable_room_totp('b3-room', $1, $2) as ok",
    [newSecret, computeTotp(newSecret)],
  );
  assert.equal(rows[0].ok, true, "With flag OFF, replacement should work as before");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT totp_secret FROM public.rooms WHERE id = 'b3-room'");
  assert.equal(checkRows[0].totp_secret, newSecret, "Secret was replaced");
  await db.close();
});

test("B3 (flag OFF): enable_identity_totp can replace without current code", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('b3-id-room', 'pass', 'recovery-phrase', false)");
  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_identity_totp('b3-id-room', $1, $2)", [oldSecret, computeTotp(oldSecret, 5)]);

  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.enable_identity_totp('b3-id-room', $1, $2) as ok",
    [newSecret, computeTotp(newSecret, 5)],
  );
  assert.equal(rows[0].ok, true, "With flag OFF, identity replacement should work as before");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT identity_totp_secret FROM public.rooms WHERE id = 'b3-id-room'");
  assert.equal(checkRows[0].identity_totp_secret, newSecret, "Identity secret was replaced");
  await db.close();
});

// ── Flag ON: replacement is refused (must disable first) ──

test("B3 (flag ON): enable_room_totp refuses to replace existing secret", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('b3-on-room', 'pass', 'recovery-phrase', false)");
  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('b3-on-room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  // Turn the flag ON.
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_totp_replacement = true");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  // Try to replace — should be refused.
  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.enable_room_totp('b3-on-room', $1, $2) as ok",
    [newSecret, computeTotp(newSecret)],
  );
  assert.equal(rows[0].ok, false, "With flag ON, replacement must be refused");

  // Verify the old secret is still in place.
  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT totp_secret FROM public.rooms WHERE id = 'b3-on-room'");
  assert.equal(checkRows[0].totp_secret, oldSecret, "Old secret must remain (not replaced)");

  await db.close();
});

test("B3 (flag ON): enable_identity_totp refuses to replace existing secret", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('b3-on-id-room', 'pass', 'recovery-phrase', false)");
  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_identity_totp('b3-on-id-room', $1, $2)", [oldSecret, computeTotp(oldSecret, 5)]);

  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_totp_replacement = true");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.enable_identity_totp('b3-on-id-room', $1, $2) as ok",
    [newSecret, computeTotp(newSecret, 5)],
  );
  assert.equal(rows[0].ok, false, "With flag ON, identity replacement must be refused");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT identity_totp_secret FROM public.rooms WHERE id = 'b3-on-id-room'");
  assert.equal(checkRows[0].identity_totp_secret, oldSecret, "Old identity secret must remain");

  await db.close();
});

// ── Flag ON: first-time setup (no existing secret) still works ──

test("B3 (flag ON): first-time enable_room_totp works (no existing secret)", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  // Turn flag ON before any TOTP is set.
  await db.query("UPDATE public.polaris_security_flags SET enforce_totp_replacement = true");

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('b3-first-room', 'pass', 'recovery-phrase', false)");

  const secret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.enable_room_totp('b3-first-room', $1, $2) as ok",
    [secret, computeTotp(secret)],
  );
  assert.equal(rows[0].ok, true, "First-time setup must work even with flag ON");

  await db.query("RESET ROLE");
  await db.close();
});

test("B3 (flag ON): first-time enable_identity_totp works (no existing secret)", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await db.query("UPDATE public.polaris_security_flags SET enforce_totp_replacement = true");

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('b3-first-id-room', 'pass', 'recovery-phrase', false)");

  const secret = crypto.randomBytes(20).toString("hex");
  const { rows } = await db.query(
    "SELECT public.enable_identity_totp('b3-first-id-room', $1, $2) as ok",
    [secret, computeTotp(secret, 5)],
  );
  assert.equal(rows[0].ok, true, "First-time identity setup must work even with flag ON");

  await db.query("RESET ROLE");
  await db.close();
});

// ── Flag ON: staged replacement works (disable then enable) ──

test("B3 (flag ON): staged replacement — disable (current code) then enable (new code)", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('b3-staged-room', 'pass', 'recovery-phrase', false)");
  const oldSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('b3-staged-room', $1, $2)", [oldSecret, computeTotp(oldSecret)]);

  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_totp_replacement = true");
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  // Step 1: disable with the current code.
  const { rows: disableRows } = await db.query(
    "SELECT public.disable_room_totp('b3-staged-room', $1) as ok",
    [computeTotp(oldSecret)],
  );
  assert.equal(disableRows[0].ok, true, "Disable with current code must succeed");

  // Step 2: enable with the new code (no existing secret now).
  const newSecret = crypto.randomBytes(20).toString("hex");
  const { rows: enableRows } = await db.query(
    "SELECT public.enable_room_totp('b3-staged-room', $1, $2) as ok",
    [newSecret, computeTotp(newSecret)],
  );
  assert.equal(enableRows[0].ok, true, "Enable with new code must succeed after disable");

  await db.query("RESET ROLE");
  const { rows: checkRows } = await db.query("SELECT totp_secret FROM public.rooms WHERE id = 'b3-staged-room'");
  assert.equal(checkRows[0].totp_secret, newSecret, "New secret is in place");

  await db.close();
});

// ── disable still requires current code regardless of flag ──

test("B3: disable_room_totp requires current code regardless of flag", async () => {
  const db = await createB3Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  await db.query("SELECT public.create_room('b3-disable-room', 'pass', 'recovery-phrase', false)");
  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('b3-disable-room', $1, $2)", [secret, computeTotp(secret)]);

  // Try to disable with wrong code.
  const { rows: wrongRows } = await db.query(
    "SELECT public.disable_room_totp('b3-disable-room', $1) as ok",
    ["00000000"],
  );
  assert.equal(wrongRows[0].ok, false, "Disable with wrong code must fail");

  // Disable with correct code.
  const { rows: rightRows } = await db.query(
    "SELECT public.disable_room_totp('b3-disable-room', $1) as ok",
    [computeTotp(secret)],
  );
  assert.equal(rightRows[0].ok, true, "Disable with correct code must succeed");

  await db.query("RESET ROLE");
  await db.close();
});

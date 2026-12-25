import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser, TEST_RECOVERY } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// G2: The old unguarded set_room_recovery_phrase is dropped. The frontend
// now calls the guarded set_recovery_phrase.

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

async function createG2Db() {
  const db = await createTestDb();
  // Load B0 (security flags).
  const b0 = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b0);
  // Load B1+B2 (adds guarded set_recovery_phrase).
  const b1b2 = await readFile(
    new URL("../supabase/migrations/20270123000000_admin_session_enforcement.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b1b2);
  // Load G2 (drops old set_room_recovery_phrase).
  const g2 = await readFile(
    new URL("../supabase/migrations/20270127000000_drop_set_room_recovery_phrase.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g2);
  return db;
}

async function setupAdminRoom(db) {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(
    `SELECT public.create_room('g2room', 'pass', '${TEST_RECOVERY}', false)`,
  );
  await db.query("RESET ROLE");
  await db.query(`UPDATE public.rooms SET is_site_admin = true WHERE id = 'g2room'`);
  return adminId;
}

async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
}

test("G2: old set_room_recovery_phrase is dropped", async () => {
  const db = await createG2Db();
  const { rows } = await db.query(`
    SELECT proname FROM pg_proc WHERE proname = 'set_room_recovery_phrase'
  `);
  assert.equal(rows.length, 0, "set_room_recovery_phrase must be dropped");
  await db.close();
});

test("G2: set_recovery_phrase exists (guarded version)", async () => {
  const db = await createG2Db();
  const { rows } = await db.query(`
    SELECT proname FROM pg_proc WHERE proname = 'set_recovery_phrase'
  `);
  assert.equal(rows.length, 1, "set_recovery_phrase must exist");
  await db.close();
});

test("G2 (flag OFF): set_recovery_phrase works without session", async () => {
  const db = await createG2Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.set_recovery_phrase('g2room', 'new-recovery-phrase') as ok",
  );
  assert.equal(rows[0].ok, true, "With flag OFF, set_recovery_phrase works");
  await db.close();
});

test("G2 (flag ON): set_recovery_phrase refused without session+step-up", async () => {
  const db = await createG2Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  // No session started — should be refused.
  const { rows } = await db.query(
    "SELECT public.set_recovery_phrase('g2room', 'new-recovery-phrase') as ok",
  );
  assert.equal(rows[0].ok, false, "With flag ON, set_recovery_phrase must be refused without session");
  await db.close();
});

test("G2 (flag ON): set_recovery_phrase works with session+critical step-up", async () => {
  const db = await createG2Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_admin_session = true, enforce_step_up = true");
  await asUser(db, adminId);

  // Start session, enable TOTP, record critical step-up.
  const { rows: sessRows } = await db.query("SELECT public.start_admin_session('g2room') as sid");
  const secret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('g2room', $1, $2)", [secret, computeTotp(secret)]);
  await db.query("SELECT public.record_step_up($1, 'critical', $2)", [sessRows[0].sid, computeTotp(secret)]);

  const { rows } = await db.query(
    "SELECT public.set_recovery_phrase('g2room', 'new-recovery-phrase') as ok",
  );
  assert.equal(rows[0].ok, true, "With session+step-up, set_recovery_phrase must work");
  await db.close();
});

test("G2: set_recovery_phrase rejects non-admin", async () => {
  const db = await createG2Db();
  await setupAdminRoom(db);
  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [otherId]);
  await asUser(db, otherId);

  const { rows } = await db.query(
    "SELECT public.set_recovery_phrase('g2room', 'new-recovery-phrase') as ok",
  );
  assert.equal(rows[0].ok, false, "Non-admin must not set recovery phrase");
  await db.close();
});

test("G2: frontend calls set_recovery_phrase (not set_room_recovery_phrase)", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../src/lib/rooms.ts", import.meta.url),
    "utf8",
  );

  // Must call set_recovery_phrase via rpc.
  assert.match(src, /rpc\(["']set_recovery_phrase["']\s*,/,
    "rooms.ts must call set_recovery_phrase RPC");

  // Must NOT call set_room_recovery_phrase via rpc.
  assert.doesNotMatch(src, /rpc\(["']set_room_recovery_phrase["']\s*,/,
    "rooms.ts must NOT call the old set_room_recovery_phrase via rpc");
});

test("G2: types.ts has set_recovery_phrase (not set_room_recovery_phrase)", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../src/integrations/supabase/types.ts", import.meta.url),
    "utf8",
  );

  assert.match(src, /set_recovery_phrase:/,
    "types.ts must declare set_recovery_phrase");
  assert.doesNotMatch(src, /set_room_recovery_phrase/,
    "types.ts must NOT declare set_room_recovery_phrase");
});

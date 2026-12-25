import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser, TEST_RECOVERY } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// G6: reclaim_admin returns 'PENDING' when a delayed recovery is started,
// so the screen can show "Recovery started, wait 24h" vs "wrong phrase".

async function createG6Db() {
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
  const b4 = await readFile(
    new URL("../supabase/migrations/20270124000000_recovery_overhaul.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b4);
  const g1 = await readFile(
    new URL("../supabase/migrations/20270126000000_record_step_up_code_verify.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g1);
  const g5g7 = await readFile(
    new URL("../supabase/migrations/20270128000000_recovery_fair_limits.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g5g7);
  const g6 = await readFile(
    new URL("../supabase/migrations/20270130000000_recovery_status_for_screen.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g6);
  return db;
}

async function setupAdminRoom(db, roomName = "g6room") {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(`SELECT public.create_room('${roomName}', 'pass', '${TEST_RECOVERY}', false)`);
  await db.query("RESET ROLE");
  await db.query(`UPDATE public.rooms SET is_site_admin = true WHERE id = '${roomName}'`);
  return adminId;
}

async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
}

test("G6 (flag OFF): reclaim_admin returns room ID (instant takeover)", async () => {
  const db = await createG6Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('g6room', $1, NULL) as result", [TEST_RECOVERY],
  );
  assert.equal(rows[0].result, "g6room", "Flag OFF → instant takeover returns room ID");
  await db.close();
});

test("G6 (flag ON): reclaim_admin returns 'PENDING' on first call", async () => {
  const db = await createG6Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('g6room', $1, NULL) as result", [TEST_RECOVERY],
  );
  assert.equal(rows[0].result, "PENDING", "Flag ON → first call returns PENDING");
  await db.close();
});

test("G6 (flag ON): reclaim_admin returns 'PENDING' on second call (still waiting)", async () => {
  const db = await createG6Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");
  await asUser(db, adminId);

  await db.query("SELECT public.reclaim_admin('g6room', $1, NULL)", [TEST_RECOVERY]);
  const { rows } = await db.query(
    "SELECT public.reclaim_admin('g6room', $1, NULL) as result", [TEST_RECOVERY],
  );
  assert.equal(rows[0].result, "PENDING", "Second call should also return PENDING");
  await db.close();
});

test("G6 (flag ON): reclaim_admin returns room ID after 24h delay passes", async () => {
  const db = await createG6Db();
  const adminId = await setupAdminRoom(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_recovery_delay = true");
  await asUser(db, adminId);

  // First call — creates pending.
  await db.query("SELECT public.reclaim_admin('g6room', $1, NULL)", [TEST_RECOVERY]);

  // Fast-forward the completes_at to the past.
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_recovery_alerts SET completes_at = now() - interval '1 hour' WHERE room_id = 'g6room' AND status = 'pending'");
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('g6room', $1, NULL) as result", [TEST_RECOVERY],
  );
  assert.equal(rows[0].result, "g6room", "After 24h → returns room ID (complete)");
  await db.close();
});

test("G6: wrong phrase returns NULL (not PENDING)", async () => {
  const db = await createG6Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('g6room', 'wrong-phrase', NULL) as result",
  );
  assert.equal(rows[0].result, null, "Wrong phrase must return NULL, not PENDING");
  await db.close();
});

test("G6: nonexistent room returns NULL", async () => {
  const db = await createG6Db();
  const adminId = await setupAdminRoom(db);
  await asUser(db, adminId);

  const { rows } = await db.query(
    "SELECT public.reclaim_admin('nonexistent-room', 'some-phrase', NULL) as result",
  );
  assert.equal(rows[0].result, null, "Nonexistent room must return NULL");
  await db.close();
});

test("G6: LoginModal shows 'Recovery started' for PENDING (not 'Incorrect')", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../src/components/LoginModal.tsx", import.meta.url),
    "utf8",
  );

  // Must check for PENDING.
  assert.match(src, /result === "PENDING"/,
    "LoginModal must check for the PENDING status");

  // Must show a "wait 24 hours" message.
  assert.match(src, /24 hours/i,
    "LoginModal must tell the user to wait 24 hours");

  // The PENDING message must NOT say "incorrect".
  const pendingBlock = src.slice(
    src.indexOf('result === "PENDING"'),
    src.indexOf("} else {", src.indexOf('result === "PENDING"')),
  );
  assert.doesNotMatch(pendingBlock, /incorrect/i,
    "PENDING message must not say 'incorrect'");
});

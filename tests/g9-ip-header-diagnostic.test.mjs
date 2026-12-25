import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser, TEST_RECOVERY } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// G9: IP header diagnostic — configurable XFF position, private-IP safety net,
// admin diagnostic function.

async function createG9Db() {
  const db = await createTestDb();
  // Load C1 (IP privacy — defines get_client_ip, app_settings, hash_ip).
  const c1 = await readFile(
    new URL("../supabase/migrations/20270118000000_ip_privacy.sql", import.meta.url),
    "utf8",
  );
  await db.exec(c1);
  // Load G9.
  const g9 = await readFile(
    new URL("../supabase/migrations/20270131000000_ip_header_diagnostic.sql", import.meta.url),
    "utf8",
  );
  await db.exec(g9);
  return db;
}

async function setupAdminRoom(db) {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query(`SELECT public.create_room('g9room', 'pass', '${TEST_RECOVERY}', false)`);
  await db.query("RESET ROLE");
  await db.query(`UPDATE public.rooms SET is_site_admin = true WHERE id = 'g9room'`);
  return adminId;
}

async function asUser(db, userId) {
  await db.query("RESET ROLE");
  await setCurrentUser(db, userId);
  await db.query("SET ROLE authenticated");
}

test("G9: xff_position setting exists with default 'last'", async () => {
  const db = await createG9Db();
  const { rows } = await db.query("SELECT value FROM public.app_settings WHERE key = 'xff_position'");
  assert.equal(rows[0].value, "last", "Default xff_position should be 'last'");
  await db.close();
});

test("G9: is_private_ip detects private ranges", async () => {
  const db = await createG9Db();
  const { rows: r1 } = await db.query("SELECT public.is_private_ip('10.0.0.1') as private");
  assert.equal(r1[0].private, true, "10.x should be private");
  const { rows: r2 } = await db.query("SELECT public.is_private_ip('192.168.1.1') as private");
  assert.equal(r2[0].private, true, "192.168.x should be private");
  const { rows: r3 } = await db.query("SELECT public.is_private_ip('127.0.0.1') as private");
  assert.equal(r3[0].private, true, "127.x should be private");
  const { rows: r4 } = await db.query("SELECT public.is_private_ip('8.8.8.8') as private");
  assert.equal(r4[0].private, false, "8.8.8.8 should NOT be private");
  await db.close();
});

test("G9: is_private_ip handles invalid input", async () => {
  const db = await createG9Db();
  const { rows } = await db.query("SELECT public.is_private_ip('not-an-ip') as private");
  assert.equal(rows[0].private, false, "Invalid IP should return false, not error");
  await db.close();
});

test("G9: get_client_ip uses last XFF entry by default", async () => {
  const db = await createG9Db();
  // Simulate a request header with multiple XFF entries.
  await db.query(`SET request.headers = '{"x-forwarded-for": "203.0.113.1, 198.51.100.2"}'`);
  const { rows } = await db.query("SELECT public.get_client_ip() as ip");
  assert.equal(rows[0].ip, "198.51.100.2", "Default position 'last' → use last entry");
  await db.close();
});

test("G9: get_client_ip can be configured to use first entry", async () => {
  const db = await createG9Db();
  await db.query("UPDATE public.app_settings SET value = 'first' WHERE key = 'xff_position'");
  await db.query(`SET request.headers = '{"x-forwarded-for": "203.0.113.1, 198.51.100.2"}'`);
  const { rows } = await db.query("SELECT public.get_client_ip() as ip");
  assert.equal(rows[0].ip, "203.0.113.1", "Position 'first' → use first entry");
  await db.close();
});

test("G9: safety net — falls back from private IP to public", async () => {
  const db = await createG9Db();
  // Last entry is private (10.0.0.1 = internal load balancer).
  // Should fall back to the previous public IP.
  await db.query(`SET request.headers = '{"x-forwarded-for": "203.0.113.5, 10.0.0.1"}'`);
  const { rows } = await db.query("SELECT public.get_client_ip() as ip");
  assert.equal(rows[0].ip, "203.0.113.5", "Should fall back from private 10.0.0.1 to public 203.0.113.5");
  await db.close();
});

test("G9: safety net — uses last if all are private", async () => {
  const db = await createG9Db();
  await db.query(`SET request.headers = '{"x-forwarded-for": "10.0.0.1, 192.168.1.1"}'`);
  const { rows } = await db.query("SELECT public.get_client_ip() as ip");
  // All private → uses the last one (best we can do).
  assert.ok(rows[0].ip, "Should still return an IP even if all are private");
  await db.close();
});

test("G9: admin_get_client_ip_diag returns diagnostic info", async () => {
  const db = await createG9Db();
  const adminId = await setupAdminRoom(db);
  await db.query(`SET request.headers = '{"x-forwarded-for": "203.0.113.1, 10.0.0.1"}'`);
  await asUser(db, adminId);

  const { rows } = await db.query("SELECT * FROM public.admin_get_client_ip_diag()");
  assert.ok(rows.length > 0, "Should return a diagnostic row");
  assert.ok(rows[0].xff_header, "Should return the XFF header");
  assert.ok(rows[0].selected_ip, "Should return the selected IP");
  assert.equal(rows[0].xff_position, "last", "Should report the configured position");
  await db.close();
});

test("G9: admin_get_client_ip_diag rejects non-admin", async () => {
  const db = await createG9Db();
  await setupAdminRoom(db);
  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [otherId]);
  await asUser(db, otherId);

  const { rows } = await db.query("SELECT * FROM public.admin_get_client_ip_diag()");
  assert.equal(rows.length, 0, "Non-admin should get no diagnostic info");
  await db.close();
});

test("G9: get_client_ip handles missing header", async () => {
  const db = await createG9Db();
  const { rows } = await db.query("SELECT public.get_client_ip() as ip");
  assert.equal(rows[0].ip, null, "Missing header should return NULL");
  await db.close();
});

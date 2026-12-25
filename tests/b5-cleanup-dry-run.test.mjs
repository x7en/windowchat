import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { createTestDb, setCurrentUser } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// B5: Verify that the enforce_cleanup_dry_run flag forces dry_run = true
// when no critical step-up is provided.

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

async function createB5Db() {
  const db = await createTestDb();
  // Load B0 (security flags).
  const b0 = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b0);
  // Load B5 (cleanup dry run guard).
  const b5 = await readFile(
    new URL("../supabase/migrations/20270122000000_cleanup_dry_run_guard.sql", import.meta.url),
    "utf8",
  );
  await db.exec(b5);
  return db;
}

// Helper: set up a site-admin room + user so cleanup can run.
async function setupSiteAdmin(db) {
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  // Create the site-admin room.
  await db.query("SELECT public.create_room('polaris', 'pass', 'recovery-phrase', false)");
  await db.query("RESET ROLE");
  // Flag as site-admin (run as owner — is_site_admin is not browser-writable).
  await db.query("UPDATE public.rooms SET is_site_admin = true WHERE id = 'polaris'");
  // Create a profile for the admin.
  await db.query(`
    INSERT INTO public.profiles (user_id, user_tag, last_active_at)
    VALUES ($1, 'admin-tag', now())
  `, [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  return adminId;
}

test("B5 (flag OFF): cleanup with dry_run=false works as before", async () => {
  const db = await createB5Db();
  await setupSiteAdmin(db);
  const { rows } = await db.query("SELECT * FROM public.cleanup_inactive_users(90, false)");
  // With flag OFF, dry_run should be false (actual deletion attempt).
  assert.equal(rows[0].dry_run, false, "With flag OFF, dry_run=false should be honored");
  await db.query("RESET ROLE");
  await db.close();
});

test("B5 (flag ON): cleanup with dry_run=false is downgraded to dry run without step-up", async () => {
  const db = await createB5Db();
  await setupSiteAdmin(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_cleanup_dry_run = true");
  await setCurrentUser(db, crypto.randomUUID());
  // Re-set to the admin since setCurrentUser clears
  await db.query("RESET ROLE");
  const adminId = await db.query("SELECT admin_user_id FROM public.rooms WHERE id = 'polaris'");
  await setCurrentUser(db, adminId.rows[0].admin_user_id);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query("SELECT * FROM public.cleanup_inactive_users(90, false)");
  // With flag ON and no session, dry_run should be forced to true.
  assert.equal(rows[0].dry_run, true, "With flag ON and no step-up, dry_run must be forced to true");
  await db.query("RESET ROLE");
  await db.close();
});

test("B5 (flag ON): cleanup with dry_run=true works regardless of step-up", async () => {
  const db = await createB5Db();
  await setupSiteAdmin(db);
  await db.query("RESET ROLE");
  await db.query("UPDATE public.polaris_security_flags SET enforce_cleanup_dry_run = true");
  const adminId = (await db.query("SELECT admin_user_id FROM public.rooms WHERE id = 'polaris'")).rows[0].admin_user_id;
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query("SELECT * FROM public.cleanup_inactive_users(90, true)");
  assert.equal(rows[0].dry_run, true, "dry_run=true should always work");
  await db.query("RESET ROLE");
  await db.close();
});

test("B5 (flag ON): cleanup with dry_run=false and valid critical step-up works", async () => {
  const db = await createB5Db();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('polaris', 'pass', 'recovery-phrase', false)");
  await db.query("RESET ROLE");
  // Flag as site-admin (run as owner — is_site_admin is not browser-writable).
  await db.query("UPDATE public.rooms SET is_site_admin = true WHERE id = 'polaris'");

  // Turn flag ON.
  await db.query("UPDATE public.polaris_security_flags SET enforce_cleanup_dry_run = true");

  // Start an admin session and record critical step-up.
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  // G1: Enable TOTP so record_step_up can verify the code.
  const totpSecret = crypto.randomBytes(20).toString("hex");
  await db.query("SELECT public.enable_room_totp('polaris', $1, $2)", [totpSecret, computeTotp(totpSecret)]);
  const { rows: sessionRows } = await db.query("SELECT public.start_admin_session('polaris') as sid");
  const sessionId = sessionRows[0].sid;
  // Record critical step-up with a valid TOTP code (G1: code verified in SQL).
  await db.query("SELECT public.record_step_up($1, 'critical', $2)", [sessionId, computeTotp(totpSecret)]);

  // Now cleanup with dry_run=false and the session — should work.
  const { rows } = await db.query(
    "SELECT * FROM public.cleanup_inactive_users(90, false, $1)",
    [sessionId],
  );
  assert.equal(rows[0].dry_run, false, "With valid critical step-up, dry_run=false should be honored");

  await db.query("RESET ROLE");
  await db.close();
});

test("B5: dry_run defaults to true on the server", async () => {
  const db = await createB5Db();
  await setupSiteAdmin(db);
  // Call with only p_days — dry_run should default to true.
  const { rows } = await db.query("SELECT * FROM public.cleanup_inactive_users(90)");
  assert.equal(rows[0].dry_run, true, "dry_run must default to true");
  await db.query("RESET ROLE");
  await db.close();
});

test("B5: cleanup refuses days < 30", async () => {
  const db = await createB5Db();
  await setupSiteAdmin(db);
  await assert.rejects(
    db.query("SELECT * FROM public.cleanup_inactive_users(10)"),
    /Minimum inactivity period is 30 days/,
  );
  await db.query("RESET ROLE");
  await db.close();
});

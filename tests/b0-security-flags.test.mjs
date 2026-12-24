import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestDb } from "./testDbHelper.mjs";
import { readFile } from "node:fs/promises";

// B0: Verify the security flags off-switch table.

async function createB0Db() {
  const db = await createTestDb();
  const sql = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(sql);
  return db;
}

test("B0: polaris_security_flags table exists with one row", async () => {
  const db = await createB0Db();
  const { rows } = await db.query("SELECT count(*) as cnt FROM public.polaris_security_flags");
  assert.equal(rows[0].cnt, 1, "exactly one row must exist");
  await db.close();
});

test("B0: all flags are OFF by default", async () => {
  const db = await createB0Db();
  const { rows } = await db.query(`
    SELECT enforce_step_up, enforce_admin_session, enforce_idle_timeouts,
           enforce_totp_replacement, enforce_cleanup_dry_run
    FROM public.polaris_security_flags WHERE id = 1
  `);
  const r = rows[0];
  assert.equal(r.enforce_step_up, false, "enforce_step_up must be OFF");
  assert.equal(r.enforce_admin_session, false, "enforce_admin_session must be OFF");
  assert.equal(r.enforce_idle_timeouts, false, "enforce_idle_timeouts must be OFF");
  assert.equal(r.enforce_totp_replacement, false, "enforce_totp_replacement must be OFF");
  assert.equal(r.enforce_cleanup_dry_run, false, "enforce_cleanup_dry_run must be OFF");
  await db.close();
});

test("B0: table is not readable by authenticated or anon", async () => {
  const db = await createB0Db();
  const { rows } = await db.query(`
    SELECT
      has_table_privilege('authenticated', 'public.polaris_security_flags', 'SELECT') AS auth_sel,
      has_table_privilege('anon', 'public.polaris_security_flags', 'SELECT') AS anon_sel,
      has_table_privilege('authenticated', 'public.polaris_security_flags', 'UPDATE') AS auth_upd,
      has_table_privilege('anon', 'public.polaris_security_flags', 'UPDATE') AS anon_upd
  `);
  const r = rows[0];
  assert.equal(r.auth_sel, false, "authenticated must not SELECT");
  assert.equal(r.anon_sel, false, "anon must not SELECT");
  assert.equal(r.auth_upd, false, "authenticated must not UPDATE");
  assert.equal(r.anon_upd, false, "anon must not UPDATE");
  await db.close();
});

test("B0: security_flag() returns false for all flags when OFF", async () => {
  const db = await createB0Db();
  for (const flag of [
    "enforce_step_up",
    "enforce_admin_session",
    "enforce_idle_timeouts",
    "enforce_totp_replacement",
    "enforce_cleanup_dry_run",
  ]) {
    const { rows } = await db.query(
      "SELECT public.security_flag($1) as val",
      [flag],
    );
    assert.equal(rows[0].val, false, `${flag} must be false`);
  }
  await db.close();
});

test("B0: security_flag() returns true after the owner flips a flag", async () => {
  const db = await createB0Db();
  // Owner flips enforce_step_up on (simulating SQL editor).
  await db.query("UPDATE public.polaris_security_flags SET enforce_step_up = true");
  const { rows } = await db.query("SELECT public.security_flag('enforce_step_up') as val");
  assert.equal(rows[0].val, true, "flag should be true after owner flips it");
  await db.close();
});

test("B0: security_flag() returns false for unknown flag names", async () => {
  const db = await createB0Db();
  const { rows } = await db.query("SELECT public.security_flag('nonexistent') as val");
  assert.equal(rows[0].val, false, "unknown flag must default to false");
  await db.close();
});

test("B0: security_flag() is not callable by authenticated", async () => {
  const db = await createB0Db();
  const { rows } = await db.query(`
    SELECT has_function_privilege('authenticated',
      'public.security_flag(text)', 'EXECUTE') as can_call
  `);
  assert.equal(rows[0].can_call, false, "authenticated must not call security_flag()");
  await db.close();
});

test("B0: migration is idempotent — running twice does not duplicate rows", async () => {
  const db = await createTestDb();
  const sql = await readFile(
    new URL("../supabase/migrations/20270120000000_security_flags_off_switch.sql", import.meta.url),
    "utf8",
  );
  await db.exec(sql);
  await db.exec(sql);  // run again
  const { rows } = await db.query("SELECT count(*) as cnt FROM public.polaris_security_flags");
  assert.equal(rows[0].cnt, 1, "still exactly one row after running twice");
  await db.close();
});

test("B0: owner can turn all flags off at once (emergency)", async () => {
  const db = await createB0Db();
  // Turn some on.
  await db.query(`
    UPDATE public.polaris_security_flags
    SET enforce_step_up = true, enforce_admin_session = true
  `);
  // Emergency: turn everything off.
  await db.query(`
    UPDATE public.polaris_security_flags
    SET enforce_step_up = false,
        enforce_admin_session = false,
        enforce_idle_timeouts = false,
        enforce_totp_replacement = false,
        enforce_cleanup_dry_run = false
  `);
  const { rows } = await db.query(`
    SELECT enforce_step_up, enforce_admin_session, enforce_idle_timeouts,
           enforce_totp_replacement, enforce_cleanup_dry_run
    FROM public.polaris_security_flags WHERE id = 1
  `);
  const r = rows[0];
  assert.equal(r.enforce_step_up, false);
  assert.equal(r.enforce_admin_session, false);
  assert.equal(r.enforce_idle_timeouts, false);
  assert.equal(r.enforce_totp_replacement, false);
  assert.equal(r.enforce_cleanup_dry_run, false);
  await db.close();
});

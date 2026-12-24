import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestDb } from "./testDbHelper.mjs";

// D2: Verify that the four F11 tables do not have excess privileges
// for authenticated after the D2 migration is applied.
//
// To simulate Supabase's default privileges (which give authenticated
// INSERT/UPDATE/DELETE on all tables), we explicitly GRANT ALL before
// running the migration, then verify the migration strips the excess.

async function createD2Db() {
  const db = await createTestDb();

  // Simulate Supabase default privileges: give authenticated broad access
  // to the four tables (as would happen in a real Supabase project).
  await db.exec(`
    GRANT ALL ON public.site_admin_audit TO authenticated;
    GRANT ALL ON public.polaris_recovery_codes TO authenticated;
    GRANT ALL ON public.polaris_recovery_alerts TO authenticated;
    GRANT ALL ON public.polaris_admin_sessions TO authenticated;
  `);

  // Load the D2 migration.
  const { readFile } = await import("node:fs/promises");
  const sql = await readFile(
    new URL("../supabase/migrations/20270119000000_tighten_table_permissions.sql", import.meta.url),
    "utf8",
  );
  await db.exec(sql);

  return db;
}

test("D2: site_admin_audit — authenticated has SELECT only, no INSERT/UPDATE/DELETE", async () => {
  const db = await createD2Db();
  const { rows } = await db.query(`
    SELECT
      has_table_privilege('authenticated', 'public.site_admin_audit', 'SELECT') AS sel,
      has_table_privilege('authenticated', 'public.site_admin_audit', 'INSERT') AS ins,
      has_table_privilege('authenticated', 'public.site_admin_audit', 'UPDATE') AS upd,
      has_table_privilege('authenticated', 'public.site_admin_audit', 'DELETE') AS del
  `);
  const r = rows[0];
  assert.equal(r.sel, true, "should have SELECT");
  assert.equal(r.ins, false, "should NOT have INSERT");
  assert.equal(r.upd, false, "should NOT have UPDATE");
  assert.equal(r.del, false, "should NOT have DELETE");
  await db.close();
});

test("D2: polaris_recovery_codes — authenticated has SELECT+DELETE, no INSERT/UPDATE", async () => {
  const db = await createD2Db();
  const { rows } = await db.query(`
    SELECT
      has_table_privilege('authenticated', 'public.polaris_recovery_codes', 'SELECT') AS sel,
      has_table_privilege('authenticated', 'public.polaris_recovery_codes', 'INSERT') AS ins,
      has_table_privilege('authenticated', 'public.polaris_recovery_codes', 'UPDATE') AS upd,
      has_table_privilege('authenticated', 'public.polaris_recovery_codes', 'DELETE') AS del
  `);
  const r = rows[0];
  assert.equal(r.sel, true, "should have SELECT");
  assert.equal(r.del, true, "should have DELETE (burn codes)");
  assert.equal(r.ins, false, "should NOT have INSERT");
  assert.equal(r.upd, false, "should NOT have UPDATE");
  await db.close();
});

test("D2: polaris_recovery_alerts — authenticated has SELECT only, no INSERT/UPDATE/DELETE", async () => {
  const db = await createD2Db();
  const { rows } = await db.query(`
    SELECT
      has_table_privilege('authenticated', 'public.polaris_recovery_alerts', 'SELECT') AS sel,
      has_table_privilege('authenticated', 'public.polaris_recovery_alerts', 'INSERT') AS ins,
      has_table_privilege('authenticated', 'public.polaris_recovery_alerts', 'UPDATE') AS upd,
      has_table_privilege('authenticated', 'public.polaris_recovery_alerts', 'DELETE') AS del
  `);
  const r = rows[0];
  assert.equal(r.sel, true, "should have SELECT");
  assert.equal(r.ins, false, "should NOT have INSERT");
  assert.equal(r.upd, false, "should NOT have UPDATE");
  assert.equal(r.del, false, "should NOT have DELETE");
  await db.close();
});

test("D2: polaris_admin_sessions — authenticated has SELECT+INSERT+UPDATE, no DELETE", async () => {
  const db = await createD2Db();
  const { rows } = await db.query(`
    SELECT
      has_table_privilege('authenticated', 'public.polaris_admin_sessions', 'SELECT') AS sel,
      has_table_privilege('authenticated', 'public.polaris_admin_sessions', 'INSERT') AS ins,
      has_table_privilege('authenticated', 'public.polaris_admin_sessions', 'UPDATE') AS upd,
      has_table_privilege('authenticated', 'public.polaris_admin_sessions', 'DELETE') AS del
  `);
  const r = rows[0];
  assert.equal(r.sel, true, "should have SELECT");
  assert.equal(r.ins, true, "should have INSERT (F3 fix is Batch B)");
  assert.equal(r.upd, true, "should have UPDATE (F3 fix is Batch B)");
  assert.equal(r.del, false, "should NOT have DELETE (excess removed)");
  await db.close();
});

test("D2: anon has no privileges on any of the four tables", async () => {
  const db = await createD2Db();
  for (const t of ["site_admin_audit", "polaris_recovery_codes", "polaris_recovery_alerts", "polaris_admin_sessions"]) {
    const { rows } = await db.query(`
      SELECT has_table_privilege('anon', 'public.${t}', 'SELECT') AS sel,
             has_table_privilege('anon', 'public.${t}', 'INSERT') AS ins
    `);
    assert.equal(rows[0].sel, false, `anon should not SELECT ${t}`);
    assert.equal(rows[0].ins, false, `anon should not INSERT ${t}`);
  }
  await db.close();
});

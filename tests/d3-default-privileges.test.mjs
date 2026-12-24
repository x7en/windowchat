import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestDb } from "./testDbHelper.mjs";

// D3: Verify that the test database simulates Supabase's default privileges.
// This catches grant mistakes: if a table is created without an explicit
// REVOKE, authenticated gets ALL privileges from the defaults.
// Tests that run as the table owner cannot see these mistakes (F2 root cause).

test("D3: default privileges give authenticated ALL on new tables (simulates Supabase)", async () => {
  const db = await createTestDb();
  // Create a table WITHOUT any explicit REVOKE — the defaults should give
  // authenticated broad access, just like Supabase would.
  await db.exec(`
    CREATE TABLE public.d3_test_no_revoke (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      data text
    );
  `);
  const { rows } = await db.query(`
    SELECT
      has_table_privilege('authenticated', 'public.d3_test_no_revoke', 'SELECT') AS sel,
      has_table_privilege('authenticated', 'public.d3_test_no_revoke', 'INSERT') AS ins,
      has_table_privilege('authenticated', 'public.d3_test_no_revoke', 'UPDATE') AS upd,
      has_table_privilege('authenticated', 'public.d3_test_no_revoke', 'DELETE') AS del
  `);
  const r = rows[0];
  // Without an explicit REVOKE, the defaults give ALL — this is what we
  // want to catch in real tables.
  assert.equal(r.sel, true, "default privileges give SELECT");
  assert.equal(r.ins, true, "default privileges give INSERT");
  assert.equal(r.upd, true, "default privileges give UPDATE");
  assert.equal(r.del, true, "default privileges give DELETE");
  await db.close();
});

test("D3: a table WITH explicit REVOKE strips the default privileges", async () => {
  const db = await createTestDb();
  await db.exec(`
    CREATE TABLE public.d3_test_with_revoke (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      data text
    );
    REVOKE ALL ON public.d3_test_with_revoke FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON public.d3_test_with_revoke TO authenticated;
  `);
  const { rows } = await db.query(`
    SELECT
      has_table_privilege('authenticated', 'public.d3_test_with_revoke', 'SELECT') AS sel,
      has_table_privilege('authenticated', 'public.d3_test_with_revoke', 'INSERT') AS ins,
      has_table_privilege('authenticated', 'public.d3_test_with_revoke', 'UPDATE') AS upd,
      has_table_privilege('authenticated', 'public.d3_test_with_revoke', 'DELETE') AS del
  `);
  const r = rows[0];
  assert.equal(r.sel, true, "explicit GRANT gives SELECT");
  assert.equal(r.ins, false, "explicit REVOKE strips INSERT");
  assert.equal(r.upd, false, "explicit REVOKE strips UPDATE");
  assert.equal(r.del, false, "explicit REVOKE strips DELETE");
  await db.close();
});

// Expected write privileges for authenticated on baseline tables.
// Every table not listed here should have NO direct write access.
// Tables listed with specific privileges are intentionally writable
// (some will be further restricted in Batch B).
const EXPECTED_WRITE = {
  // F3 vulnerability: browsers can write admin sessions directly.
  // Batch B (B1) will restrict this to SECURITY DEFINER functions only.
  polaris_admin_sessions: { INSERT: true, UPDATE: true },
  // Intentional: members burn recovery codes after use.
  polaris_recovery_codes: { DELETE: true },
};

test("D3: baseline tables do not have excess write privileges from defaults", async () => {
  // Every table in the baseline should have its excess default privileges
  // stripped by explicit REVOKE statements. If any table is missing a
  // REVOKE, this test catches it — that is how F2 got through.
  const db = await createTestDb();
  const { rows } = await db.query(`
    SELECT tablename,
      has_table_privilege('authenticated', 'public.' || tablename, 'INSERT') AS ins,
      has_table_privilege('authenticated', 'public.' || tablename, 'UPDATE') AS upd,
      has_table_privilege('authenticated', 'public.' || tablename, 'DELETE') AS del
    FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  `);
  for (const row of rows) {
    if (row.tablename.startsWith("d3_test_")) continue;
    const expected = EXPECTED_WRITE[row.tablename] ?? {};
    for (const priv of ["ins", "upd", "del"]) {
      const privName = { ins: "INSERT", upd: "UPDATE", del: "DELETE" }[priv];
      const hasPriv = row[priv];
      const expectsPriv = expected[privName] ?? false;
      if (hasPriv && !expectsPriv) {
        assert.fail(
          `Table ${row.tablename} has ${privName} for authenticated — ` +
          `missing REVOKE? (default privileges not stripped)`,
        );
      }
    }
  }
  await db.close();
});

test("D3: anon cannot INSERT into any baseline table (defaults stripped by REVOKE)", async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    SELECT tablename,
      has_table_privilege('anon', 'public.' || tablename, 'INSERT') AS can_insert
    FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  `);
  for (const row of rows) {
    if (row.tablename.startsWith("d3_test_")) continue;
    if (row.can_insert) {
      assert.fail(`Table ${row.tablename} has INSERT for anon — missing REVOKE?`);
    }
  }
  await db.close();
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestDb } from "./testDbHelper.mjs";

test("A5: baseline grants INSERT on sender_signature to authenticated", async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    SELECT
      has_column_privilege('authenticated', 'public.messages', 'sender_signature', 'INSERT')  AS can_insert_sig,
      has_column_privilege('authenticated', 'public.messages', 'is_announcement',   'INSERT') AS can_insert_ann,
      has_column_privilege('authenticated', 'public.messages', 'content',            'INSERT') AS can_insert_content
  `);
  const r = rows[0];
  // The fix: sender_signature must be insertable by authenticated.
  assert.equal(r.can_insert_sig, true, "authenticated should have INSERT on sender_signature");
  // Regression guards: announcement column must NOT be insertable by browsers.
  assert.equal(r.can_insert_ann, false, "authenticated must NOT have INSERT on is_announcement");
  // Regular content column must still be insertable.
  assert.equal(r.can_insert_content, true, "authenticated should have INSERT on content");
  await db.close();
});

test("A5: baseline alone is sufficient — 20270107 and 20270108 are not needed", async () => {
  // If the baseline already contains everything from those migrations,
  // loading just the baseline should not error and the sender_signature
  // column + grant should be present.
  const db = await createTestDb();
  const { rows } = await db.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'messages'
      AND column_name = 'sender_signature'
  `);
  assert.equal(rows.length, 1, "sender_signature column must exist in baseline");
  await db.close();
});

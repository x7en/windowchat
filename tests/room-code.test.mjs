import assert from "node:assert/strict";
import { test } from "node:test";

import crypto from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

import { readFile } from "node:fs/promises";

// ── Database setup (same as polaris-dual-totp.test.mjs) ─────────────

async function createRoomCodeDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;

    CREATE SCHEMA extensions;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE TABLE auth.current_user (id uuid);
    CREATE FUNCTION auth.uid() RETURNS uuid
      LANGUAGE sql STABLE AS $$ SELECT id FROM auth.current_user LIMIT 1 $$;

    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (
      id text PRIMARY KEY,
      name text,
      public boolean NOT NULL DEFAULT false,
      file_size_limit bigint
    );
    CREATE TABLE storage.objects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bucket_id text NOT NULL REFERENCES storage.buckets(id),
      name text NOT NULL,
      metadata jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION storage.foldername(path text) RETURNS text[]
      LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(path, '/') $$;
    CREATE POLICY unrelated_storage_policy ON storage.objects
      FOR SELECT TO authenticated USING (bucket_id = 'unrelated');

    GRANT USAGE ON SCHEMA public, auth, storage, extensions TO anon, authenticated, service_role;
    GRANT SELECT ON auth.current_user TO authenticated, service_role;
    GRANT SELECT ON storage.buckets TO authenticated;
    GRANT SELECT, INSERT ON storage.objects TO authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid(), storage.foldername(text) TO authenticated, service_role;
  `);

  const migrations = [
    "20261212000000_windowchat.sql",
    "20261216000000_room_bans_and_kick_update.sql",
    "20261213000000_rate_limiter_fix.sql",
    "20261219000000_totp_auth.sql",
    "20261220000000_polaris_dual_totp.sql",
    "20261221000000_polaris_digit_swap.sql",
    "20261222000000_room_code.sql",
    "20261223000000_set_recovery_phrase.sql",
    "20261224000000_strict_attachment_policies.sql",
    "20261225000000_profile_features.sql",
    "20261226000000_auto_delete_inactive.sql",
  ];

  for (const file of migrations) {
    const sql = await readFile(
      new URL(`../supabase/migrations/${file}`, import.meta.url),
      "utf8",
    );
    const cleaned = file === "20261212000000_windowchat.sql"
      ? sql.replace(/DO \$\$.*?RAISE EXCEPTION.*?\$\$;/s, "")
      : sql;
    await db.exec(cleaned);
  }

  return db;
}

async function setCurrentUser(db, userId) {
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
}

async function one(db, sql, params) {
  const result = (await db.query(sql, params)).rows;
  return result[0] ?? {};
}

// ── Tests ───────────────────────────────────────────────────────────

test("create_room returns jsonb with id and room_code", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.create_room('Test Room', 'secret', 'recovery-phrase', true) AS result",
  );
  const result = rows[0].result;
  assert.equal(result.id, "test-room", "create_room should return the slugified id");
  assert.ok(result.room_code, "create_room should return a room_code");
  assert.equal(result.room_code.length, 8, "room_code should be 8 characters");

  await db.query("RESET ROLE");
});

test("room_code is stored in the rooms table", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.create_room('My Room', 'pass', 'recovery-phrase', true) AS result",
  );
  const code = rows[0].result.room_code;

  const { rows: stored } = await db.query(
    "SELECT room_code FROM public.rooms WHERE id = 'my-room'",
  );
  assert.equal(stored[0].room_code, code, "room_code should be stored in the rooms table");

  await db.query("RESET ROLE");
});

test("room_code is unique across rooms", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  // Create 10 rooms and verify all codes are unique
  const codes = [];
  for (let i = 0; i < 10; i++) {
    const { rows } = await db.query(
      `SELECT public.create_room('Room ${i}', 'pass', 'recovery-phrase', true) AS result`,
    );
    codes.push(rows[0].result.room_code);
  }

  const unique = new Set(codes);
  assert.equal(unique.size, 10, "All 10 room codes should be unique");

  await db.query("RESET ROLE");
});

test("room_code uses only unambiguous characters (no I, O, 0, 1)", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  const validChars = /^[A-HJ-NP-Z2-9]+$/;
  for (let i = 0; i < 20; i++) {
    const { rows } = await db.query(
      `SELECT public.create_room('Ambig ${i}', 'pass', 'recovery-phrase', true) AS result`,
    );
    const code = rows[0].result.room_code;
    assert.match(
      code,
      validChars,
      `room_code "${code}" should not contain I, O, 0, or 1`,
    );
  }

  await db.query("RESET ROLE");
});

test("rooms_public view includes room_code", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.create_room('View Test', 'pass', 'recovery-phrase', true) AS result",
  );
  const expectedCode = rows[0].result.room_code;

  const { rows: viewRows } = await db.query(
    "SELECT room_code FROM public.rooms_public WHERE id = 'view-test'",
  );
  assert.equal(viewRows[0].room_code, expectedCode, "rooms_public should expose room_code");

  await db.query("RESET ROLE");
});

test("site_admin_list_rooms includes room_code", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, memberId]);

  // Admin creates and joins the admin room
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('ops', 'admin-pass', 'admin-recovery', true)");
  await db.query("RESET ROLE");

  // Flag the room as site admin (database owner only — like the baseline test)
  await db.query("UPDATE public.rooms SET is_site_admin = true WHERE id = 'ops'");

  // Admin creates a regular room
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.create_room('Regular Room', 'pass', 'recovery-phrase', true) AS result",
  );
  const expectedCode = rows[0].result.room_code;
  await db.query("RESET ROLE");

  // List rooms as site admin
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows: listed } = await db.query(
    "SELECT room_id, room_code FROM public.site_admin_list_rooms()",
  );
  assert.equal(listed.length, 1, "Should list only the non-admin room");
  assert.equal(listed[0].room_id, "regular-room");
  assert.equal(listed[0].room_code, expectedCode, "Listed room should have its room_code");

  await db.query("RESET ROLE");
});

test("room_code can be used to flag a room as admin", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");

  const { rows } = await db.query(
    "SELECT public.create_room('Polaris', 'pass', 'recovery-phrase', true) AS result",
  );
  const code = rows[0].result.room_code;
  await db.query("RESET ROLE");

  // Flag the room using its room_code (as the database owner would)
  await db.query("UPDATE public.rooms SET is_site_admin = true WHERE room_code = $1", [code]);

  // Verify
  const { rows: check } = await db.query(
    "SELECT is_site_admin FROM public.rooms WHERE room_code = $1",
    [code],
  );
  assert.equal(check[0].is_site_admin, true, "Room should be flagged as site admin via room_code");
});

test("set_room_recovery_phrase lets admin set a new recovery phrase", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, otherId]);

  // Admin creates a room
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('recovery-test', 'pass', 'original-phrase', true)");
  await db.query("RESET ROLE");

  // Admin sets a new recovery phrase
  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.set_room_recovery_phrase('recovery-test', 'new-phrase-123') as ok",
  );
  assert.equal(rows[0].ok, true, "Admin should be able to set a new recovery phrase");
  await db.query("RESET ROLE");

  // Verify the new phrase works with reclaim_admin (bypasses TOTP)
  await setCurrentUser(db, otherId);
  await db.query("SET ROLE authenticated");
  const { rows: reclaim } = await db.query(
    "SELECT public.reclaim_admin('recovery-test', 'new-phrase-123', NULL) as ok",
  );
  assert.equal(reclaim[0].ok, "recovery-test", "New recovery phrase should work with reclaim_admin");

  // Old phrase should NOT work anymore
  const { rows: oldReclaim } = await db.query(
    "SELECT public.reclaim_admin('recovery-test', 'original-phrase', NULL) as ok",
  );
  assert.equal(oldReclaim[0].ok, null, "Old recovery phrase should no longer work");

  await db.query("RESET ROLE");
});

test("set_room_recovery_phrase rejects short phrases", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1)", [adminId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('short-test', 'pass', 'original-phrase', true)");

  const { rows } = await db.query(
    "SELECT public.set_room_recovery_phrase('short-test', 'short') as ok",
  );
  assert.equal(rows[0].ok, false, "Short recovery phrase should be rejected");

  await db.query("RESET ROLE");
});

test("set_room_recovery_phrase rejects non-admins", async () => {
  const db = await createRoomCodeDb();
  const adminId = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [adminId, otherId]);

  await setCurrentUser(db, adminId);
  await db.query("SET ROLE authenticated");
  await db.query("SELECT public.create_room('nonadmin-test', 'pass', 'original-phrase', true)");
  await db.query("RESET ROLE");

  await setCurrentUser(db, otherId);
  await db.query("SET ROLE authenticated");
  const { rows } = await db.query(
    "SELECT public.set_room_recovery_phrase('nonadmin-test', 'new-phrase-123') as ok",
  );
  assert.equal(rows[0].ok, false, "Non-admin should not be able to set recovery phrase");

  await db.query("RESET ROLE");
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

// B-4: The initial migration is now in supabase/legacy-migrations/ after the
// migration squash. This test specifically validates the INITIAL migration's
// behavior (freshness check, initial schema, function count=12). The squashed
// baseline (full schema) is tested by the other test files via testDbHelper.mjs.
const baselineSql = await readFile(
  new URL("../supabase/legacy-migrations/20261212000000_windowchat.sql", import.meta.url),
  "utf8",
);

async function rows(db, sql, params) {
  return (await db.query(sql, params)).rows;
}

async function one(db, sql, params) {
  const result = await rows(db, sql, params);
  return result[0];
}

async function setCurrentUser(db, userId) {
  await db.query("DELETE FROM auth.current_user");
  if (userId) await db.query("INSERT INTO auth.current_user (id) VALUES ($1)", [userId]);
}

async function asAuthenticated(db, userId, fn) {
  await setCurrentUser(db, userId);
  await db.exec("SET ROLE authenticated");
  try {
    return await fn();
  } finally {
    await db.exec("RESET ROLE");
  }
}

async function createDatabase() {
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
  await db.exec(baselineSql);
  return db;
}

test("WindowChat baseline creates an empty, private installation", async () => {
  const db = await createDatabase();
  try {
    const counts = await one(db, `
      SELECT
        (SELECT count(*) FROM public.rooms) AS rooms,
        (SELECT count(*) FROM public.room_members) AS members,
        (SELECT count(*) FROM public.messages) AS messages,
        (SELECT count(*) FROM public.profiles) AS profiles,
        (SELECT count(*) FROM public.auth_attempts) AS attempts,
        (SELECT count(*) FROM auth.users) AS users,
        (SELECT count(*) FROM storage.objects) AS objects
    `);
    assert.deepEqual(counts, {
      rooms: 0,
      members: 0,
      messages: 0,
      profiles: 0,
      attempts: 0,
      users: 0,
      objects: 0,
    });

    const bucket = await one(db, `
      SELECT id, name, public, file_size_limit
      FROM storage.buckets WHERE id = 'chat-media'
    `);
    assert.deepEqual(bucket, {
      id: "chat-media",
      name: "chat-media",
      public: false,
      file_size_limit: 12582912,
    });

    const publication = await one(db, `
      SELECT count(*)::int AS count FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages'
    `);
    assert.equal(publication.count, 1);

    const policies = await rows(db, `
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'storage' AND tablename = 'objects'
      ORDER BY policyname
    `);
    assert.deepEqual(
      policies.map((row) => row.policyname),
      [
        "unrelated_storage_policy",
        "windowchat_read_avatars",
        "windowchat_read_files",
        "windowchat_upload_avatars",
        "windowchat_upload_files",
      ],
    );

    const functions = await one(db, `
      SELECT count(*)::int AS count FROM pg_proc p
      JOIN pg_namespace n ON p.pronamespace = n.oid
      WHERE n.nspname = 'public' AND p.prokind = 'f'
    `);
    assert.equal(functions.count, 12);

    const rlsTables = await rows(db, `
      SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON c.relnamespace = n.oid
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      ORDER BY c.relname
    `);
    assert.deepEqual(
      rlsTables.map((row) => row.relname),
      ["auth_attempts", "messages", "profiles", "room_members", "rooms"],
    );

    assert.equal(
      (await one(db, `SELECT has_table_privilege('authenticated', 'public.messages', 'INSERT') AS ok`)).ok,
      true,
    );
    assert.equal(
      (await one(db, `SELECT has_table_privilege('authenticated', 'public.messages', 'DELETE') AS ok`)).ok,
      false,
    );
    assert.equal(
      (await one(db, `SELECT has_table_privilege('anon', 'public.messages', 'SELECT') AS ok`)).ok,
      false,
    );
    assert.equal(
      (await one(db, `SELECT has_column_privilege('authenticated', 'public.rooms', 'id', 'SELECT') AS ok`)).ok,
      true,
    );
    assert.equal(
      (await one(db, `SELECT has_column_privilege('authenticated', 'public.rooms', 'password_hash', 'SELECT') AS ok`)).ok,
      false,
    );

    await assert.rejects(db.exec(baselineSql), /fresh project|already exists|duplicate/i);
  } finally {
    await db.close();
  }
});

test("WindowChat baseline refuses a non-empty target", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(`
      CREATE ROLE anon NOLOGIN;
      CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN;
      CREATE SCHEMA extensions;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY);
      CREATE TABLE auth.current_user (id uuid);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT null::uuid $$;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint);
      CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, metadata jsonb);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      CREATE FUNCTION storage.foldername(path text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(path, '/') $$;
      INSERT INTO auth.users (id) VALUES ('11111111-1111-1111-1111-111111111111');
    `);
    await assert.rejects(db.exec(baselineSql), /fresh project/);
  } finally {
    await db.close();
  }
});

test("WindowChat baseline supports rooms, profiles, messages, media and admin flows", async () => {
  const db = await createDatabase();
  const admin = "11111111-1111-1111-1111-111111111111";
  const member = "22222222-2222-2222-2222-222222222222";
  const outsider = "33333333-3333-3333-3333-333333333333";
  const replacement = "44444444-4444-4444-4444-444444444444";

  try {
    await db.exec(`
      INSERT INTO auth.users (id) VALUES
        ('${admin}'), ('${member}'), ('${outsider}'), ('${replacement}');
    `);

    await asAuthenticated(db, admin, async () => {
      const created = await one(db, `
        SELECT public.create_room('Test Room', 'secret', 'recovery-phrase', true) AS id
      `);
      assert.equal(created.id, "test-room");
    });

    await asAuthenticated(db, admin, async () => {
      await assert.rejects(
        db.query(`SELECT public.create_room('Short Recovery', '', 'short', true)`),
        /at least 8 characters/,
      );
    });

    await asAuthenticated(db, member, async () => {
      assert.equal(
        (await one(db, `SELECT public.join_room('test-room', 'wrong') AS ok`)).ok,
        false,
      );
      assert.equal(
        (await one(db, `SELECT public.join_room('test-room', 'secret') AS ok`)).ok,
        true,
      );
    });

    await asAuthenticated(db, member, async () => {
      const profile = await one(db, `
        INSERT INTO public.profiles (user_id, display_name)
        VALUES (auth.uid(), 'Member')
        RETURNING user_tag
      `);
      assert.match(profile.user_tag, /^#[0-9]{4}$/);
      await assert.rejects(
        db.query(`INSERT INTO public.profiles (user_id, display_name) VALUES ('${admin}', 'Nope')`),
        /row-level security|policy/i,
      );
    });

    await asAuthenticated(db, member, async () => {
      await db.query(`
        INSERT INTO public.messages (room_id, sender_name, sender_user_id, content, media_type)
        VALUES ('test-room', 'Member', auth.uid(), 'hello', 'text')
      `);
      const seen = await rows(db, `SELECT content FROM public.messages WHERE room_id = 'test-room'`);
      assert.deepEqual(seen.map((row) => row.content), ["hello"]);
    });

    await asAuthenticated(db, outsider, async () => {
      await assert.rejects(
        db.query(`
          INSERT INTO public.messages (room_id, sender_name, sender_user_id, content, media_type)
          VALUES ('test-room', 'Outsider', auth.uid(), 'nope', 'text')
        `),
        /row-level security|policy/i,
      );
      assert.deepEqual(await rows(db, `SELECT * FROM public.messages WHERE room_id = 'test-room'`), []);
    });

    await asAuthenticated(db, member, async () => {
      await db.query(`
        UPDATE public.room_members
        SET last_read_at = now()
        WHERE room_id = 'test-room' AND user_id = auth.uid()
      `);
      const updated = await db.query(`
        UPDATE public.room_members
        SET last_read_at = now()
        WHERE room_id = 'test-room' AND user_id = '${admin}'
        RETURNING id
      `);
      assert.deepEqual(updated.rows, []);
    });

    await asAuthenticated(db, member, async () => {
      await db.query(`
        INSERT INTO storage.objects (bucket_id, name, metadata)
        VALUES ('chat-media', 'test-room/file.txt', '{"size":"5"}')
      `);
      await db.query(`
        INSERT INTO storage.objects (bucket_id, name, metadata)
        VALUES ('chat-media', 'avatars/${member}/avatar.png', '{"size":"9"}')
      `);
      await assert.rejects(
        db.query(`
          INSERT INTO storage.objects (bucket_id, name, metadata)
          VALUES ('chat-media', 'avatars/${admin}/avatar.png', '{"size":"9"}')
        `),
        /row-level security|policy/i,
      );
    });

    await asAuthenticated(db, admin, async () => {
      const visible = await rows(db, `
        SELECT name FROM storage.objects WHERE bucket_id = 'chat-media' ORDER BY name
      `);
      assert.deepEqual(
        visible.map((row) => row.name),
        [`avatars/${member}/avatar.png`, "test-room/file.txt"],
      );
    });

    await asAuthenticated(db, outsider, async () => {
      assert.deepEqual(await rows(db, `SELECT * FROM storage.objects WHERE bucket_id = 'chat-media'`), []);
      await assert.rejects(
        db.query(`
          INSERT INTO storage.objects (bucket_id, name, metadata)
          VALUES ('chat-media', 'test-room/nope.txt', '{"size":"1"}')
        `),
        /row-level security|policy/i,
      );
    });

    await asAuthenticated(db, replacement, async () => {
      assert.equal(
        (await one(db, `SELECT public.reclaim_admin('test-room', 'recovery-phrase') AS ok`)).ok,
        true,
      );
    });
    assert.equal(
      (await one(db, `SELECT admin_user_id::text AS id FROM public.rooms WHERE id = 'test-room'`)).id,
      replacement,
    );
    assert.deepEqual(
      await rows(db, `SELECT user_id::text AS id FROM public.room_members WHERE room_id = 'test-room' ORDER BY id`),
      [{ id: member }, { id: replacement }],
    );

    await asAuthenticated(db, replacement, async () => {
      assert.equal(
        (await one(db, `SELECT public.set_room_encryption('test-room', false) AS ok`)).ok,
        true,
      );
      assert.equal(
        (await one(db, `SELECT public.change_room_password('test-room', 'new-secret') AS ok`)).ok,
        true,
      );
    });

    await db.exec(`
      INSERT INTO public.rooms (id, name, admin_user_id, password_hash, admin_recovery_hash, is_site_admin)
      VALUES ('ops', 'Ops', '${replacement}', 'hash', 'hash', true);
      INSERT INTO public.room_members (room_id, user_id) VALUES ('ops', '${replacement}');
    `);
    await assert.rejects(
      db.exec(`
        INSERT INTO public.rooms (id, name, admin_user_id, is_site_admin)
        VALUES ('bad-admin', 'Bad', '${replacement}', true)
      `),
      /check|constraint/i,
    );

    await asAuthenticated(db, replacement, async () => {
      assert.equal(
        (await one(db, `SELECT public.is_site_admin_user() AS ok`)).ok,
        true,
      );
      const listed = await rows(db, `SELECT room_id FROM public.site_admin_list_rooms()`);
      assert.deepEqual(listed.map((row) => row.room_id), ["test-room"]);
      assert.equal(
        (await one(db, `SELECT public.site_admin_delete_room('test-room') AS ok`)).ok,
        true,
      );
      assert.equal(
        (await one(db, `SELECT public.site_admin_delete_room('ops') AS ok`)).ok,
        false,
      );
    });
    assert.equal((await one(db, `SELECT count(*)::int AS count FROM public.rooms`)).count, 1);
  } finally {
    await db.close();
  }
});

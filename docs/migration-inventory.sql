-- WindowChat: optional read-only inventory, NOT a schema migration.
-- Not needed for a fresh installation, which should hold no rows at all; use the
-- verification queries in docs/self-hosting-plan.md for that. This query is for
-- comparing two datasets, such as a backup and a restore, or two snapshots of one
-- environment. Run it as an authorized operator with full visibility of the app
-- tables and Storage catalog; a room member would see partial counts.
-- No Auth records, room IDs, file paths or message bodies are returned.
WITH objects AS (
  SELECT name,
         CASE WHEN metadata->>'size' ~ '^[0-9]+$'
              THEN (metadata->>'size')::numeric END AS bytes
  FROM storage.objects
  WHERE bucket_id = 'chat-media'
),
-- Count distinct referenced paths, including avatars; a path may be reused.
paths AS (
  SELECT media_path AS path FROM public.messages WHERE media_path IS NOT NULL
  UNION
  SELECT avatar_path FROM public.profiles WHERE avatar_path IS NOT NULL
),
-- These patterns describe possible encodings, not proof of encryption.
message_stats AS (
  SELECT count(*) AS total,
         count(*) FILTER (WHERE content LIKE '{"iv":"%","ct":"%"}') AS json_candidates,
         count(*) FILTER (WHERE content LIKE 'enc:v1:%') AS prefix_candidates
  FROM public.messages
)
SELECT 'rooms' AS metric, count(*) AS value FROM public.rooms
UNION ALL SELECT 'room_members', count(*) FROM public.room_members
UNION ALL SELECT 'profiles', count(*) FROM public.profiles
UNION ALL SELECT 'auth_attempts', count(*) FROM public.auth_attempts
UNION ALL SELECT 'messages', total FROM message_stats
UNION ALL SELECT 'messages.json_iv_ct_candidates', json_candidates FROM message_stats
UNION ALL SELECT 'messages.enc_v1_candidates', prefix_candidates FROM message_stats
UNION ALL SELECT 'chat_media.objects', count(*) FROM objects
UNION ALL SELECT 'chat_media.unknown_sizes', count(*) FROM objects WHERE bytes IS NULL
-- A missing size makes the total unknown, not zero. An empty bucket is zero.
UNION ALL SELECT 'chat_media.bytes',
  CASE WHEN count(bytes) = count(*) THEN coalesce(sum(bytes), 0) END FROM objects
UNION ALL SELECT 'references.absolute_urls', count(*) FROM paths WHERE path ~* '^https?://'
UNION ALL SELECT 'references.missing_relative_paths', count(*) FROM paths p
  WHERE p.path !~* '^https?://'
    AND NOT EXISTS (SELECT 1 FROM objects o WHERE o.name = p.path)
ORDER BY metric;

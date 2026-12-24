-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️  DO NOT REPLAY — LEGACY MIGRATION (already in baseline_schema.sql)
-- ════════════════════════════════════════════════════════════════════════════
-- Everything in this file (columns, grants, the distribute_key_packages function)
-- is already present in supabase/migrations/20270106000000_baseline_schema.sql.
--
-- The only exception was the GRANT INSERT (sender_signature), which was missing
-- from the baseline. That grant has now been added to the baseline directly
-- (A5 fix), so this file is fully superseded.
--
-- Running this on a fresh database built from the baseline is unnecessary.
-- Running it on the live database is unnecessary (already applied).
-- ════════════════════════════════════════════════════════════════════════════
--
-- Batch 9: M-7 message signing + M-8 key verification.
--
-- M-7: Add sender_signature column to messages so recipients can verify
--      that the message was signed by the claimed sender's ECDSA key.
-- M-8: Add signing_public_key column to user_public_keys so each user's
--      ECDSA verification key is available to roommates.
--      Add distribution_signature to key_packages so recipients can verify
--      that a key package came from the claimed admin (item 32).

-- M-7: Message sender signature (ECDSA P-256, SHA-256, base64).
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS sender_signature text;

-- Grant INSERT on the new column so authenticated room members can send
-- signed messages. The baseline's table-level grant covers this, but if a
-- database has column-level grants (from older migrations), the column
-- needs its own grant. Safe to run twice.
GRANT INSERT (sender_signature) ON public.messages TO authenticated;

-- M-8 item 32: Key package distribution signature (admin signs ephemeral
-- public key + recipient ID so the recipient can verify origin).
ALTER TABLE public.key_packages ADD COLUMN IF NOT EXISTS distribution_signature text;

-- M-8: ECDSA signing public key (SPKI base64) alongside the existing
-- ECDH public key. Nullable for backward compatibility (users who haven't
-- generated a signing key yet).
ALTER TABLE public.user_public_keys ADD COLUMN IF NOT EXISTS signing_public_key text;

-- Grant read access to the signing_public_key column (same RLS as public_key).
-- The existing pubkey_select_roommates policy covers the whole row, so
-- authenticated users who share a room can already read it.
GRANT SELECT (user_id, public_key, signing_public_key) ON public.user_public_keys TO authenticated;
GRANT INSERT (user_id, public_key, signing_public_key) ON public.user_public_keys TO authenticated;
GRANT UPDATE (public_key, signing_public_key) ON public.user_public_keys TO authenticated;

-- M-8 (item 32): Update distribute_key_packages to also store the
-- distribution_signature from each package's JSON.
CREATE OR REPLACE FUNCTION public.distribute_key_packages(
  p_room_id text, p_message text, p_key_version text,
  p_ephemeral_public_key text, p_packages jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_announcement_id uuid;
  v_pkg jsonb;
  v_recipient uuid;
  v_sig text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.messages (room_id, sender_name, content, media_type, is_announcement, announcement_data)
  VALUES (p_room_id, 'System', p_message, 'text', true,
          jsonb_build_object('type', 'key_rotation', 'key_version', p_key_version))
  RETURNING id INTO v_announcement_id;
  FOR v_pkg IN SELECT * FROM jsonb_array_elements(p_packages) LOOP
    v_recipient := (v_pkg->>'recipient_user_id')::uuid;
    v_sig := v_pkg->>'distribution_signature';
    IF EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_recipient) THEN
      INSERT INTO public.key_packages (room_id, announcement_id, recipient_user_id, admin_user_id,
                                        ephemeral_public_key, encrypted_key, key_version, distribution_signature)
      VALUES (p_room_id, v_announcement_id, v_recipient, auth.uid(),
              p_ephemeral_public_key, v_pkg->>'encrypted_key', p_key_version, v_sig)
      ON CONFLICT (room_id, recipient_user_id, key_version) DO UPDATE
        SET ephemeral_public_key = EXCLUDED.ephemeral_public_key,
            encrypted_key = EXCLUDED.encrypted_key,
            distribution_signature = EXCLUDED.distribution_signature,
            imported_at = NULL,
            created_at = now();
    END IF;
  END LOOP;
  RETURN v_announcement_id;
END;
$$;
REVOKE ALL ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

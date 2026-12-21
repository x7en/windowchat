-- Secure recipient-specific key distribution (ECIES) + announcements.
--
-- Announcements are message rows with is_announcement=true; they render as
-- cards in the chat feed. Key packages are per-recipient ECIES-encrypted room
-- keys stored in key_packages, retrievable only by the recipient while they
-- remain a member.
BEGIN;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_announcement boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS announcement_data jsonb;
GRANT SELECT (is_announcement, announcement_data) ON public.messages TO authenticated;

-- Per-user ECDH public key (P-256 SPKI base64). Private key stays in the
-- browser. Used for ECIES: admin encrypts the room key to each recipient.
CREATE TABLE IF NOT EXISTS public.user_public_keys (
  user_id uuid PRIMARY KEY,
  public_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_public_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_public_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_public_keys TO authenticated;
GRANT INSERT, UPDATE ON public.user_public_keys TO authenticated;
CREATE POLICY pubkey_select_roommates ON public.user_public_keys FOR SELECT TO authenticated
  USING (public.shares_room_with(user_id));
CREATE POLICY pubkey_insert_own ON public.user_public_keys FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY pubkey_update_own ON public.user_public_keys FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Per-recipient encrypted key packages. Each row is one room key encrypted
-- via ECIES for one recipient. RLS ensures only the recipient (who is still a
-- member) can read their own package.
CREATE TABLE IF NOT EXISTS public.key_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  announcement_id uuid,
  recipient_user_id uuid NOT NULL,
  admin_user_id uuid NOT NULL,
  ephemeral_public_key text NOT NULL,
  encrypted_key text NOT NULL,
  key_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  imported_at timestamptz,
  UNIQUE (room_id, recipient_user_id, key_version)
);
ALTER TABLE public.key_packages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.key_packages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.key_packages TO authenticated;
GRANT UPDATE (imported_at) ON public.key_packages TO authenticated;
GRANT ALL ON public.key_packages TO service_role;
CREATE POLICY keypkg_select_recipient ON public.key_packages FOR SELECT TO authenticated
  USING (recipient_user_id = auth.uid() AND public.is_room_member(room_id));
CREATE POLICY keypkg_update_imported ON public.key_packages FOR UPDATE TO authenticated
  USING (recipient_user_id = auth.uid()) WITH CHECK (recipient_user_id = auth.uid());

-- Admin-only: creates the announcement message + stores per-recipient packages.
-- Verifies admin ownership and that each recipient is a current member.
CREATE FUNCTION public.distribute_key_packages(
  p_room_id text, p_message text, p_key_version text,
  p_ephemeral_public_key text, p_packages jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_announcement_id uuid;
  v_pkg jsonb;
  v_recipient uuid;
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
    IF EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_recipient) THEN
      INSERT INTO public.key_packages (room_id, announcement_id, recipient_user_id, admin_user_id,
                                        ephemeral_public_key, encrypted_key, key_version)
      VALUES (p_room_id, v_announcement_id, v_recipient, auth.uid(),
              p_ephemeral_public_key, v_pkg->>'encrypted_key', p_key_version)
      ON CONFLICT (room_id, recipient_user_id, key_version) DO UPDATE
        SET ephemeral_public_key = EXCLUDED.ephemeral_public_key,
            encrypted_key = EXCLUDED.encrypted_key,
            imported_at = NULL,
            created_at = now();
    END IF;
  END LOOP;
  RETURN v_announcement_id;
END;
$$;
REVOKE ALL ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.distribute_key_packages(text, text, text, text, jsonb) TO authenticated;

-- Admin-only: view import status for each recipient of a given key version.
CREATE FUNCTION public.admin_key_package_status(p_room_id text, p_key_version text)
RETURNS TABLE(recipient_user_id uuid, imported_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE id = p_room_id AND admin_user_id = auth.uid()) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT recipient_user_id, imported_at, created_at
    FROM public.key_packages
    WHERE room_id = p_room_id AND key_version = p_key_version
    ORDER BY created_at;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_key_package_status(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_key_package_status(text, text) TO authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
                 AND schemaname = 'public' AND tablename = 'key_packages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.key_packages;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Batch 3: No silent plaintext (H-3).
--
-- Once a room has was_ever_encrypted = true, encryption_enabled cannot be
-- turned off. The DB function set_room_encryption is revoked from
-- authenticated, and a BEFORE UPDATE trigger enforces it at the DB level
-- so even direct SQL (or a future function) cannot disable it.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════
-- H-3: Trigger — prevent disabling encryption once it was ever enabled
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.prevent_encryption_disable()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- If the room was ever encrypted and someone tries to turn it off, reject.
  IF OLD.was_ever_encrypted = true AND NEW.encryption_enabled = false THEN
    RAISE EXCEPTION 'Encryption cannot be disabled once it has been enabled for a room';
  END IF;
  -- was_ever_encrypted is sticky: once true, always true.
  IF OLD.was_ever_encrypted = true THEN
    NEW.was_ever_encrypted := true;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_encryption_disable() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS rooms_prevent_encryption_disable ON public.rooms;
CREATE TRIGGER rooms_prevent_encryption_disable
  BEFORE UPDATE OF encryption_enabled, was_ever_encrypted ON public.rooms
  FOR EACH ROW EXECUTE FUNCTION public.prevent_encryption_disable();

-- ═══════════════════════════════════════════════════════════════════
-- H-3: Revoke the set_room_encryption function from authenticated
-- ═══════════════════════════════════════════════════════════════════
-- The function still exists (for migrations and internal use) but
-- authenticated users can no longer call it. The client-side
-- setRoomEncryption function is removed from rooms.ts.
REVOKE EXECUTE ON FUNCTION public.set_room_encryption(text, boolean) FROM authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

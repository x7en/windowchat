// Secure recipient-specific key distribution via ECIES + announcement import.
//
// The admin encrypts the new room key separately for each selected recipient
// using ECDH key agreement. The raw key never touches the server in plaintext.

import { supabase } from "@/integrations/supabase/client";
import {
  deriveSharedKey,
  ensureUserKeyPair,
  importUserPublicKey,
  toBase64,
  fromBase64,
} from "@/lib/userKeys";
import { storePrevRoomKey, storeRoomKey, readRoomKey, importRoomKey } from "@/lib/roomCrypto";

export interface KeyPackage {
  id: string;
  announcement_id: string | null;
  imported_at: string | null;
  ephemeral_public_key: string;
  encrypted_key: string;
  key_version: string;
}

export interface PackageStatus {
  recipient_user_id: string;
  imported_at: string | null;
  created_at: string;
}

// ---- Admin: distribute the current room key to selected recipients ----

/**
 * Encrypts the current room key for each selected recipient and creates an
 * announcement in the chat feed with per-recipient key packages.
 *
 * @returns the announcement message id, or null on failure.
 */
export async function distributeKey(
  roomId: string,
  adminUserId: string,
  recipientUserIds: string[],
  message: string,
): Promise<string | null> {
  if (recipientUserIds.length === 0) {
    throw new Error("Select at least one member to receive the key.");
  }

  // The room key to distribute (base64 raw AES key from localStorage).
  const roomKeyExported = readRoomKey(roomId);
  if (!roomKeyExported) {
    throw new Error("This device has no room key to distribute.");
  }
  const roomKeyBytes = fromBase64(roomKeyExported);

  // Fetch each recipient's ECDH public key.
  const { data: pubKeyRows, error: fetchError } = await supabase
    .from("user_public_keys")
    .select("user_id, public_key")
    .in("user_id", recipientUserIds);

  if (fetchError) throw new Error(`Could not load recipient keys: ${fetchError.message}`);

  const pubKeyMap = new Map<string, string>();
  for (const row of pubKeyRows ?? []) {
    pubKeyMap.set(row.user_id, row.public_key);
  }

  // Generate one ephemeral ECDH key pair for this distribution.
  const ephemeralKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey", "deriveBits"],
  );
  const ephemeralPriv = ephemeralKeyPair.privateKey;
  const ephemeralPubSpki = await crypto.subtle.exportKey("spki", ephemeralKeyPair.publicKey);
  const ephemeralPubBase64 = toBase64(new Uint8Array(ephemeralPubSpki));

  const keyVersion = `rot-${Date.now()}`;
  const packages: Array<{ recipient_user_id: string; encrypted_key: string }> = [];

  for (const recipientId of recipientUserIds) {
    const recipientPubBase64 = pubKeyMap.get(recipientId);
    if (!recipientPubBase64) continue; // recipient hasn't generated a key pair yet

    const recipientPubKey = await importUserPublicKey(recipientPubBase64);
    const sharedKey = await deriveSharedKey(ephemeralPriv, recipientPubKey);

    // AES-GCM encrypt the room key bytes under the shared key.
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      sharedKey,
      roomKeyBytes,
    );
    const encryptedKey = JSON.stringify({
      iv: toBase64(iv),
      ct: toBase64(new Uint8Array(ct)),
    });

    packages.push({ recipient_user_id: recipientId, encrypted_key: encryptedKey });
  }

  if (packages.length === 0) {
    throw new Error(
      "None of the selected members have generated a key pair yet. " +
        "They need to open the room at least once first.",
    );
  }

  const { data: announcementId, error: rpcError } = await supabase.rpc(
    "distribute_key_packages",
    {
      p_room_id: roomId,
      p_message: message,
      p_key_version: keyVersion,
      p_ephemeral_public_key: ephemeralPubBase64,
      p_packages: packages,
    },
  );

  if (rpcError) throw new Error(`Distribution failed: ${rpcError.message}`);
  return announcementId as string | null;
}

// ---- Recipient: fetch packages for the current user in this room ----

/**
 * Fetches all key packages addressed to the current user in a room.
 * RLS ensures only the recipient (who is still a member) gets rows.
 */
export async function fetchMyKeyPackages(roomId: string): Promise<Record<string, KeyPackage>> {
  const { data, error } = await supabase
    .from("key_packages")
    .select(
      "id, announcement_id, imported_at, ephemeral_public_key, encrypted_key, key_version",
    )
    .eq("room_id", roomId);

  if (error) throw new Error(error.message);
  const map: Record<string, KeyPackage> = {};
  for (const row of (data ?? []) as KeyPackage[]) {
    if (row.announcement_id) map[row.announcement_id] = row;
  }
  return map;
}

// ---- Recipient: import a key from a package ----

/**
 * Decrypts the room key from a key package using ECIES, validates it, stores
 * it locally, and marks the package as imported.
 *
 * @returns true on success.
 */
export async function importKeyFromPackage(
  roomId: string,
  userId: string,
  pkg: KeyPackage,
): Promise<boolean> {
  // 1. Ensure the user's ECDH private key is available.
  const myPrivateKey = await ensureUserKeyPair(userId);

  // 2. Import the ephemeral public key from the package.
  const ephemeralPubKey = await importUserPublicKey(pkg.ephemeral_public_key);

  // 3. Derive the same shared secret the admin used.
  const sharedKey = await deriveSharedKey(myPrivateKey, ephemeralPubKey);

  // 4. Decrypt the room key.
  const parsed = JSON.parse(pkg.encrypted_key) as { iv: string; ct: string };
  const plainBytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(parsed.iv) },
    sharedKey,
    fromBase64(parsed.ct),
  );
  const roomKeyBase64 = toBase64(new Uint8Array(plainBytes));

  // 5. Validate: the decrypted key must be importable as AES-GCM.
  try {
    await importRoomKey(roomKeyBase64);
  } catch {
    throw new Error("The decrypted key is not a valid AES-256 key.");
  }

  // 6. Store locally — promote the current key to fallback if it exists.
  const currentKey = readRoomKey(roomId);
  if (currentKey && currentKey !== roomKeyBase64) {
    storePrevRoomKey(roomId, currentKey);
  }
  storeRoomKey(roomId, roomKeyBase64);

  // 7. Mark the package as imported server-side.
  const { error } = await supabase
    .from("key_packages")
    .update({ imported_at: new Date().toISOString() })
    .eq("id", pkg.id);

  if (error) throw new Error(`Key saved, but could not mark as imported: ${error.message}`);

  return true;
}

// ---- Admin: view distribution status ----

export async function fetchPackageStatus(
  roomId: string,
  keyVersion: string,
): Promise<PackageStatus[]> {
  const { data, error } = await supabase.rpc("admin_key_package_status", {
    p_room_id: roomId,
    p_key_version: keyVersion,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as PackageStatus[];
}

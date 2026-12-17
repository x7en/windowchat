// Per-user ECDH key pair for secure recipient-specific key distribution (ECIES).
//
// Each user generates a P-256 ECDH key pair on first use:
//   - Private key: stored in browser localStorage (extractable PKCS8 base64).
//   - Public key:  stored in the `user_public_keys` table (SPKI base64).
//
// The private key never leaves the browser. The public key is readable only by
// users who share a room with the owner (RLS via shares_room_with).
//
// Distribution (admin): generate an ephemeral ECDH key pair, then for each
// recipient derive a shared secret via ECDH(ephemeral_private, recipient_public)
// and AES-GCM-encrypt the room key under it.
//
// Import (recipient): derive the same shared secret via
// ECDH(my_private, ephemeral_public) and AES-GCM-decrypt the room key.

import { supabase } from "@/integrations/supabase/client";

const PRIV_KEY_PREFIX = "userEcdhPriv:";
const PUB_KEY_PREFIX = "userEcdhPub:";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Ensures the current user has an ECDH key pair available. Generates one if
 * missing, stores the private key locally and uploads the public key.
 * Returns the private CryptoKey (non-extractable) for deriveKey/deriveBits.
 */
export async function ensureUserKeyPair(
  userId: string,
): Promise<CryptoKey> {
  if (!userId) throw new Error("No user id for key pair generation");

  const storedPriv = localStorage.getItem(`${PRIV_KEY_PREFIX}${userId}`);
  const storedPub = localStorage.getItem(`${PUB_KEY_PREFIX}${userId}`);

  if (storedPriv && storedPub) {
    try {
      const privateKey = await crypto.subtle.importKey(
        "pkcs8",
        fromBase64(storedPriv),
        { name: "ECDH", namedCurve: "P-256" },
        false,
        ["deriveKey", "deriveBits"],
      );
      // Re-upload public key if missing on server (e.g. after clearing DB).
      const { data } = await supabase
        .from("user_public_keys")
        .select("public_key")
        .eq("user_id", userId)
        .maybeSingle();
      if (!data) {
        await supabase
          .from("user_public_keys")
          .upsert({ user_id: userId, public_key: storedPub });
      }
      return privateKey;
    } catch {
      // Corrupted key — fall through to regeneration.
    }
  }

  // Generate a new P-256 ECDH key pair.
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey", "deriveBits"],
  );

  // Export and store both halves.
  const privPkcs8 = await crypto.subtle.exportKey("pkcs8", privateKey);
  const privBase64 = toBase64(new Uint8Array(privPkcs8));
  const pubSpki = await crypto.subtle.exportKey("spki", publicKey);
  const pubBase64 = toBase64(new Uint8Array(pubSpki));

  localStorage.setItem(`${PRIV_KEY_PREFIX}${userId}`, privBase64);
  localStorage.setItem(`${PUB_KEY_PREFIX}${userId}`, pubBase64);

  const { error } = await supabase
    .from("user_public_keys")
    .upsert({ user_id: userId, public_key: pubBase64 });
  if (error) throw new Error(`Could not store public key: ${error.message}`);

  // Re-import as non-extractable for actual use.
  return crypto.subtle.importKey(
    "pkcs8",
    fromBase64(privBase64),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveKey", "deriveBits"],
  );
}

/**
 * Imports another user's ECDH public key (SPKI base64) into a CryptoKey.
 */
export async function importUserPublicKey(spkiBase64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "spki",
    fromBase64(spkiBase64),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
}

/**
 * Derives a 256-bit AES-GCM shared key from an ECDH key agreement.
 * ECDH(myPrivateKey, theirPublicKey) → shared secret → AES-GCM key.
 */
export async function deriveSharedKey(
  myPrivateKey: CryptoKey,
  theirPublicKey: CryptoKey,
): Promise<CryptoKey> {
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: theirPublicKey },
    myPrivateKey,
    256,
  );
  return crypto.subtle.importKey(
    "raw",
    bits,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export { toBase64, fromBase64 };

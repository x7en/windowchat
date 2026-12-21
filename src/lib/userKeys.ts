// Per-user cryptographic key pairs for secure messaging.
//
// Each user generates two P-256 key pairs on first use:
//
//   1. ECDH key pair (key agreement / ECIES):
//      - Private key: stored in IndexedDB as a non-extractable CryptoKey.
//      - Public key:  stored in the `user_public_keys` table (SPKI base64).
//      - Used for: deriving shared secrets for key distribution.
//
//   2. ECDSA key pair (message signing / M-7):
//      - Private key: stored in IndexedDB as a non-extractable CryptoKey.
//      - Public key:  stored in the `user_public_keys` table (SPKI base64).
//      - Used for: signing message ciphertext so recipients can verify origin.
//
// M-8 (item 16): Private keys are NEVER stored as extractable base64 strings.
// They are generated with extractable=false and stored directly as CryptoKey
// objects in IndexedDB. The key material cannot be exported or serialized.
//
// M-8 (item 32): Key packages include the admin's ECDSA signature over the
// ephemeral public key + recipient ID, so recipients can verify the package
// came from the claimed sender (see keyDistribution.ts).
//
// Backward compatibility: if a user has an old extractable ECDH key in
// localStorage (from before M-8), it is migrated to IndexedDB as a
// non-extractable key and the localStorage copy is wiped.

import { supabase } from "@/integrations/supabase/client";
import { putKey, getKey, deleteKey } from "@/lib/keyStore";

const PRIV_ECDH_PREFIX = "userEcdhPrivIdb:";
const PRIV_ECDSA_PREFIX = "userEcdsaPrivIdb:";
const PUB_ECDH_PREFIX = "userEcdhPub:";
const PUB_ECDSA_PREFIX = "userEcdsaPub:";

// Legacy localStorage prefix (pre-M-8) — used for migration only.
const LEGACY_PRIV_ECDH_PREFIX = "userEcdhPriv:";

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

// ── ECDH key pair (key agreement) ───────────────────────────────────

/**
 * Ensures the current user has an ECDH key pair available. Generates one if
 * missing, stores the private key in IndexedDB (non-extractable) and uploads
 * the public key. Returns the private CryptoKey.
 */
export async function ensureUserKeyPair(userId: string): Promise<CryptoKey> {
  if (!userId) throw new Error("No user id for key pair generation");

  // Try IndexedDB first (M-8: non-extractable CryptoKey).
  const stored = await getKey<CryptoKey>(`${PRIV_ECDH_PREFIX}${userId}`);
  if (stored) {
    // Re-upload public key if missing on server (e.g. after clearing DB).
    const storedPub = localStorage.getItem(`${PUB_ECDH_PREFIX}${userId}`);
    if (storedPub) {
      const { data } = await supabase
        .from("user_public_keys")
        .select("public_key")
        .eq("user_id", userId)
        .maybeSingle();
      if (!data) {
        await supabase.from("user_public_keys").upsert({ user_id: userId, public_key: storedPub });
      }
    }
    return stored;
  }

  // M-8 migration: if an old extractable key exists in localStorage, import it
  // as non-extractable into IndexedDB and wipe the localStorage copy.
  const legacyPriv = localStorage.getItem(`${LEGACY_PRIV_ECDH_PREFIX}${userId}`);
  const storedPub = localStorage.getItem(`${PUB_ECDH_PREFIX}${userId}`);
  if (legacyPriv && storedPub) {
    try {
      const privateKey = await crypto.subtle.importKey(
        "pkcs8",
        fromBase64(legacyPriv),
        { name: "ECDH", namedCurve: "P-256" },
        false, // non-extractable
        ["deriveKey", "deriveBits"],
      );
      await putKey(`${PRIV_ECDH_PREFIX}${userId}`, privateKey);
      localStorage.removeItem(`${LEGACY_PRIV_ECDH_PREFIX}${userId}`);

      const { data } = await supabase
        .from("user_public_keys")
        .select("public_key")
        .eq("user_id", userId)
        .maybeSingle();
      if (!data) {
        await supabase.from("user_public_keys").upsert({ user_id: userId, public_key: storedPub });
      }
      return privateKey;
    } catch {
      // Corrupted legacy key — fall through to regeneration.
    }
  }

  // Generate a new P-256 ECDH key pair (non-extractable from the start).
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false, // non-extractable — M-8 item 16
    ["deriveKey", "deriveBits"],
  );

  // Export only the public key (private key stays non-extractable in IndexedDB).
  const pubSpki = await crypto.subtle.exportKey("spki", publicKey);
  const pubBase64 = toBase64(new Uint8Array(pubSpki));

  await putKey(`${PRIV_ECDH_PREFIX}${userId}`, privateKey);
  localStorage.setItem(`${PUB_ECDH_PREFIX}${userId}`, pubBase64);

  const { error } = await supabase
    .from("user_public_keys")
    .upsert({ user_id: userId, public_key: pubBase64 });
  if (error) throw new Error(`Could not store public key: ${error.message}`);

  return privateKey;
}

// ── ECDSA key pair (message signing — M-7) ──────────────────────────

/**
 * Ensures the current user has an ECDSA signing key pair. Generates one if
 * missing, stores the private key in IndexedDB (non-extractable) and uploads
 * the signing public key. Returns the private CryptoKey for signing.
 */
export async function ensureUserSigningKey(userId: string): Promise<CryptoKey> {
  if (!userId) throw new Error("No user id for signing key generation");

  const stored = await getKey<CryptoKey>(`${PRIV_ECDSA_PREFIX}${userId}`);
  if (stored) return stored;

  // Generate a new P-256 ECDSA key pair (non-extractable).
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false, // non-extractable — M-8 item 16
    ["sign", "verify"],
  );

  const pubSpki = await crypto.subtle.exportKey("spki", publicKey);
  const pubBase64 = toBase64(new Uint8Array(pubSpki));

  await putKey(`${PRIV_ECDSA_PREFIX}${userId}`, privateKey);
  localStorage.setItem(`${PUB_ECDSA_PREFIX}${userId}`, pubBase64);

  // Upload the signing public key alongside the ECDH public key.
  const { error } = await supabase
    .from("user_public_keys")
    .update({ signing_public_key: pubBase64 })
    .eq("user_id", userId);
  if (error) throw new Error(`Could not store signing key: ${error.message}`);

  return privateKey;
}

/**
 * Signs a message (ciphertext string) with the user's ECDSA private key.
 * Returns the signature as base64. Used by sendMessage (M-7).
 */
export async function signMessage(privateKey: CryptoKey, data: string): Promise<string> {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(data),
  );
  return toBase64(new Uint8Array(signature));
}

/**
 * Verifies a message signature against the sender's ECDSA public key.
 * Returns true if the signature is valid, false otherwise. Used by the
 * message display flow (M-7).
 */
export async function verifyMessageSignature(
  publicKeyBase64: string,
  data: string,
  signatureBase64: string,
): Promise<boolean> {
  try {
    const publicKey = await crypto.subtle.importKey(
      "spki",
      fromBase64(publicKeyBase64),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      fromBase64(signatureBase64),
      new TextEncoder().encode(data),
    );
  } catch {
    return false;
  }
}

// ── Public key utilities ────────────────────────────────────────────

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
  return crypto.subtle.importKey("raw", bits, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/**
 * Removes all stored keys for a user (ECDH + ECDSA private keys from IndexedDB,
 * public keys from localStorage). Used on sign-out.
 */
export async function clearUserKeys(userId: string): Promise<void> {
  await deleteKey(`${PRIV_ECDH_PREFIX}${userId}`);
  await deleteKey(`${PRIV_ECDSA_PREFIX}${userId}`);
  localStorage.removeItem(`${PUB_ECDH_PREFIX}${userId}`);
  localStorage.removeItem(`${PUB_ECDSA_PREFIX}${userId}`);
  localStorage.removeItem(`${LEGACY_PRIV_ECDH_PREFIX}${userId}`);
}

/**
 * Fetches the signing public keys (SPKI base64) for a set of users.
 * Returns a map of user_id → signing_public_key. Users without a signing
 * key are omitted from the result. Used for M-7 message signature verification.
 */
export async function fetchSigningPublicKeys(userIds: string[]): Promise<Record<string, string>> {
  if (userIds.length === 0) return {};
  const { data, error } = await supabase
    .from("user_public_keys")
    .select("user_id, signing_public_key")
    .in("user_id", userIds);
  if (error) return {};
  const map: Record<string, string> = {};
  for (const row of data ?? []) {
    if (row.signing_public_key) map[row.user_id] = row.signing_public_key;
  }
  return map;
}

export { toBase64, fromBase64 };

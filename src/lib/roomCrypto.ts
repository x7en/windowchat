// Per-room AES-GCM key. Generated in the browser, stored only in this
// device's localStorage, and never sent to the server in any form.
//
// After a key rotation the previous key is kept as a decryption-only fallback
// (encKeyPrev:) so messages sent by members who haven't imported the new key
// yet remain readable until everyone is on the new key.

const KEY_PREFIX = "encKey:";
const PREV_KEY_PREFIX = "encKeyPrev:";

export const ENCRYPTED_PLACEHOLDER = "[encrypted message]";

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

export async function generateRoomKey(): Promise<{ key: CryptoKey; exported: string }> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const raw = await crypto.subtle.exportKey("raw", key);
  return { key, exported: toBase64(new Uint8Array(raw)) };
}

export async function importRoomKey(exported: string): Promise<CryptoKey> {
  const raw = fromBase64(exported.trim());
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export function storeRoomKey(roomId: string, exported: string): void {
  localStorage.setItem(`${KEY_PREFIX}${roomId}`, exported.trim());
}

export function readRoomKey(roomId: string): string | null {
  return localStorage.getItem(`${KEY_PREFIX}${roomId}`);
}

export function forgetRoomKey(roomId: string): void {
  localStorage.removeItem(`${KEY_PREFIX}${roomId}`);
}

// Previous key — kept only to decrypt messages that other members encrypted
// with the old key during a rotation window. Promoted away on the next rotation.
export function storePrevRoomKey(roomId: string, exported: string): void {
  localStorage.setItem(`${PREV_KEY_PREFIX}${roomId}`, exported.trim());
}

export function readPrevRoomKey(roomId: string): string | null {
  return localStorage.getItem(`${PREV_KEY_PREFIX}${roomId}`);
}

export async function loadPrevRoomKey(roomId: string): Promise<CryptoKey | null> {
  const stored = readPrevRoomKey(roomId);
  if (!stored) return null;
  try {
    return await importRoomKey(stored);
  } catch {
    return null;
  }
}

export function forgetPrevRoomKey(roomId: string): void {
  localStorage.removeItem(`${PREV_KEY_PREFIX}${roomId}`);
}

function normalizeKeys(keys: CryptoKey | CryptoKey[] | null): CryptoKey[] {
  if (!keys) return [];
  return Array.isArray(keys) ? keys : [keys];
}

export async function loadRoomKey(roomId: string): Promise<CryptoKey | null> {
  const stored = readRoomKey(roomId);
  if (!stored) return null;
  try {
    return await importRoomKey(stored);
  } catch {
    return null;
  }
}

export async function encryptText(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return JSON.stringify({ iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) });
}

function parseCiphertext(stored: string): { iv: string; ct: string } | null {
  if (!stored.startsWith("{")) return null;
  let parsed: { iv?: unknown; ct?: unknown };
  try {
    parsed = JSON.parse(stored) as { iv?: unknown; ct?: unknown };
  } catch {
    return null;
  }
  if (typeof parsed?.iv !== "string" || typeof parsed?.ct !== "string") return null;
  return { iv: parsed.iv, ct: parsed.ct };
}

/** True when the stored string is valid {iv, ct} ciphertext, not plaintext. */
export function isCiphertext(stored: string): boolean {
  return parseCiphertext(stored) !== null;
}

/**
 * Decrypts ciphertext, returning the plaintext on success or `null` if no key
 * in the set can open it. Unlike {@link decryptText} this never returns a
 * placeholder — it is meant for callers (e.g. key rotation) that must know
 * whether decryption actually worked before acting on the result.
 */
export async function tryDecryptText(
  keys: CryptoKey | CryptoKey[] | null,
  stored: string,
): Promise<string | null> {
  const parsed = parseCiphertext(stored);
  if (!parsed) return stored; // plaintext passes through
  for (const key of normalizeKeys(keys)) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(parsed.iv) },
        key,
        fromBase64(parsed.ct),
      );
      return new TextDecoder().decode(plain);
    } catch {
      // try the next key
    }
  }
  return null;
}

/**
 * Branch on the message's own stored shape, not the room's current setting:
 * valid {iv, ct} is ciphertext (placeholder when it can't be opened), and
 * anything else is plain text that renders as-is. Accepts a single key or an
 * array (current + previous fallbacks) so rotated history stays readable.
 */
export async function decryptText(
  keys: CryptoKey | CryptoKey[] | null,
  stored: string,
): Promise<string> {
  const parsed = parseCiphertext(stored);
  if (!parsed) return stored;
  const keyList = normalizeKeys(keys);
  if (keyList.length === 0) return ENCRYPTED_PLACEHOLDER;
  for (const key of keyList) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(parsed.iv) },
        key,
        fromBase64(parsed.ct),
      );
      return new TextDecoder().decode(plain);
    } catch {
      // try the next key
    }
  }
  return ENCRYPTED_PLACEHOLDER;
}

export async function encryptBlob(key: CryptoKey, blob: Blob): Promise<Blob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const buf = await blob.arrayBuffer();
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, buf);
  return new Blob([iv, new Uint8Array(ct)], { type: "application/octet-stream" });
}

export async function decryptBlob(
  keys: CryptoKey | CryptoKey[] | null,
  blob: Blob,
  type?: string,
): Promise<Blob> {
  const keyList = normalizeKeys(keys);
  if (keyList.length === 0) throw new Error("No decryption key available");
  const buf = new Uint8Array(await blob.arrayBuffer());
  let lastError: unknown;
  for (const key of keyList) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: buf.slice(0, 12) },
        key,
        buf.slice(12),
      );
      return new Blob([plain], type ? { type } : undefined);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("Decryption failed");
}

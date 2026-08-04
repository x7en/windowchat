// Per-room AES-GCM key. Generated in the browser, stored only in this
// device's localStorage, and never sent to the server in any form.

const KEY_PREFIX = "encKey:";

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

/**
 * Branch on the message's own stored shape, not the room's current setting:
 * valid {iv, ct} is ciphertext (placeholder when it can't be opened), and
 * anything else is plain text that renders as-is.
 */
export async function decryptText(key: CryptoKey | null, stored: string): Promise<string> {
  const parsed = parseCiphertext(stored);
  if (!parsed) return stored;
  if (!key) return ENCRYPTED_PLACEHOLDER;

  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(parsed.iv) },
      key,
      fromBase64(parsed.ct),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return ENCRYPTED_PLACEHOLDER;
  }
}

export async function encryptBlob(key: CryptoKey, blob: Blob): Promise<Blob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const buf = await blob.arrayBuffer();
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, buf);
  return new Blob([iv, new Uint8Array(ct)], { type: "application/octet-stream" });
}

export async function decryptBlob(key: CryptoKey, blob: Blob, type?: string): Promise<Blob> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: buf.slice(0, 12) },
    key,
    buf.slice(12),
  );
  return new Blob([plain], type ? { type } : undefined);
}
